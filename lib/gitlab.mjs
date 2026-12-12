import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { shareablePath, readFrozen, relativePath, sha256, SNAPSHOT_ID } from "./policy.mjs";

const exec = promisify(execFile);
const id = z.number().int().positive();
const maxPage = 500;
const page = z.number().int().min(1).max(maxPage);
const sha = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u);
const configuration = z.object({
  origin: z.string().refine((value) => {
    const url = URL.parse(value);
    return url?.protocol === "https:" && url.origin === value;
  }),
  projectId: id,
  projectPath: z.string().regex(/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+$/u).refine(relativePath),
  keychainService: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/u).optional(),
  keychainAccount: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,119}$/u).optional(),
  gitleaks: z.string().startsWith("/").optional(),
}).strict();
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const messages = {
  GITLAB_CREDENTIAL_UNAVAILABLE: "无法读取本机的 GitLab 只读令牌。",
  GITLAB_AUTH_REQUIRED: "GitLab 拒绝了只读令牌，请核对令牌是否有效。",
  GITLAB_ACCESS_DENIED: "GitLab 未授予所请求资源的查看权限。",
  GITLAB_NOT_FOUND: "GitLab 资源不存在、已不可见，或该任务没有保留日志。",
  GITLAB_RATE_LIMIT: "GitLab 查询已达频率限制，请稍后再试。",
  GITLAB_RESPONSE_LIMIT: "GitLab 返回内容超过本次读取上限。",
  GITLAB_SCAN_UNAVAILABLE: "无法完成 GitLab 内容的凭据检查。",
  GITLAB_SENSITIVE_METADATA: "GitLab 摘要包含疑似凭据，整份摘要已隐藏。",
  GITLAB_MR_VERSION_REQUIRED: "请先查第一页，带上清单中的快照 ID 和差异版本号再继续。",
  GITLAB_MR_VERSION_CHANGED: "合并请求的差异版本已变化，请从第一页重新查证。",
  GITLAB_MR_INCOMPLETE: "远端未提供完整的合并请求差异，无法确认改动范围。",
  GITLAB_PAGE_INVALID: "远端分页信息异常，无法确认后续记录。",
  GITLAB_PAGE_LIMIT: "仍有记录超出分页上限，请缩小查询范围。",
  GITLAB_MR_FILE_UNAVAILABLE: "本页没有这个可共享文件的 GitLab 补丁。",
  GITLAB_SNAPSHOT_UNAVAILABLE: "当前本地快照不可用，无法核对 GitLab 补丁的路径权限。",
  GITLAB_SNAPSHOT_MISMATCH: "用于批准补丁路径的本地快照已更新，请重新查询 MR 的改动文件。",
  GITLAB_READ_FAILED: "GitLab 暂时无法读取，请核对本机网络和项目配置。",
};
const httpErrors = {
  401: "GITLAB_AUTH_REQUIRED", 403: "GITLAB_ACCESS_DENIED",
  404: "GITLAB_NOT_FOUND", 429: "GITLAB_RATE_LIMIT",
};

class GitLabError extends Error {}

export function loadGitLab(state, { requireKeychain = false, scanner = "gitleaks" } = {}) {
  try {
    const config = configuration.parse(JSON.parse(readFrozen(state, "gitlab.json", 4096).toString("utf8")));
    if (Boolean(config.keychainService) !== Boolean(config.keychainAccount) || (requireKeychain && !config.keychainService)) {
      throw new Error("Both GitLab keychain identifiers are required.");
    }
    return { ...config, ...(!config.keychainService && { tokenDirectory: state }), gitleaks: config.gitleaks ?? scanner };
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function readCredential({ keychainService, keychainAccount, tokenDirectory }) {
  try {
    if (!keychainService) return readFrozen(tokenDirectory, "gitlab.token", 512).toString("utf8").trim();
    const { stdout } = await exec("/usr/bin/security", [
      "find-generic-password", "-s", keychainService, "-a", keychainAccount, "-w",
    ], { timeout: 9_000, maxBuffer: 4096 });
    return stdout.trim();
  } catch {
    throw new GitLabError("GITLAB_CREDENTIAL_UNAVAILABLE");
  }
}

async function responseText(response, maxBytes) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new GitLabError("GITLAB_RESPONSE_LIMIT");
      chunks.push(value);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function gitLabReader(config, token, fetchRemote) {
  const apiRoot = config.origin + "/api/v4/projects/" + config.projectId;
  return async (resource, { query, trace = false } = {}) => {
    const url = new URL(apiRoot + resource);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const response = await fetchRemote(url, {
      method: "GET",
      headers: { "Private-Token": token, Accept: trace ? "text/plain" : "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new GitLabError(httpErrors[response.status] ?? "GITLAB_READ_FAILED");
    }
    const content = await responseText(response, trace ? 8 * 1024 * 1024 : 4 * 1024 * 1024);
    return { body: trace ? content : JSON.parse(content), nextPage: response.headers.get("x-next-page") };
  };
}

function cleanText(text, token) {
  return text.replace(/\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]/gu, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/gu, "")
    .replaceAll(token, "[REDACTED]")
    .replace(/(\b(?:authorization|proxy-authorization|private-token|job-token|cookie|set-cookie)\s*:[ \t]*)[^\n]+/giu, "$1[REDACTED]")
    .replace(/(\b[\w-]*(?:token|password|secret|api[_-]?key|credential)[\w-]*[ \t]*=[ \t]*)(?:"[^"\n]*"|'[^'\n]*'|[^\s;]+)/giu, "$1[REDACTED]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/giu, "$1[REDACTED]@");
}

async function scanSecrets(scanner, text) {
  return new Promise((resolve, reject) => {
    const unavailable = () => reject(new GitLabError("GITLAB_SCAN_UNAVAILABLE"));
    const child = execFile(scanner, [
      "stdin", "--redact=100", "--no-banner", "--log-level", "error", "--exit-code", "10",
      "--ignore-gitleaks-allow", "--gitleaks-ignore-path", "/dev/null",
      "--report-format", "json", "--report-path", "-",
    ], {
      cwd: "/", env: { PATH: process.env.PATH, LC_ALL: "C" }, timeout: 6_000,
      maxBuffer: 2 * 1024 * 1024,
    }, (error, output) => {
      if (!error) return resolve([]);
      if (error.code !== 10) return unavailable();
      try {
        const entries = JSON.parse(output);
        if (!Array.isArray(entries) || !entries.length) return unavailable();
        resolve(entries);
      } catch {
        unavailable();
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(text);
  });
}

async function redactBody(context, text) {
  const clean = cleanText(text, context.token);
  const findings = await scanSecrets(context.config.gitleaks, clean);
  if (!findings.length) return { text: clean, redacted: clean !== text };
  const lines = clean.split("\n");
  for (const { StartLine, EndLine } of findings) {
    if (!Number.isSafeInteger(StartLine) || !Number.isSafeInteger(EndLine)
      || StartLine < 1 || EndLine < StartLine || EndLine > lines.length) {
      throw new GitLabError("GITLAB_SCAN_UNAVAILABLE");
    }
    lines.fill("[REDACTED]", StartLine - 1, EndLine);
  }
  return { text: lines.join("\n"), redacted: true };
}

function paginate(result, current, pageSize) {
  if (!Array.isArray(result.body)) throw new GitLabError("GITLAB_READ_FAILED");
  if (result.nextPage === "" || (result.nextPage === null && result.body.length < pageSize)) return {};
  if (result.nextPage !== null && result.nextPage !== String(current + 1)) throw new GitLabError("GITLAB_PAGE_INVALID");
  if (current >= maxPage) throw new GitLabError("GITLAB_PAGE_LIMIT");
  return { nextPage: current + 1 };
}

const version = z.object({
  id, merge_request_id: id, head_commit_sha: sha, base_commit_sha: sha, start_commit_sha: sha,
  state: z.literal("collected"), real_size: z.string().regex(/^(0|[1-9]\d*)$/u),
});

async function readVersionPage({ read }, { iid, diffVersionId, page = 1 }) {
  const endpoint = "/merge_requests/" + iid + "/versions";
  const { body: versions } = await read(endpoint, { query: { per_page: 1 } });
  const latest = version.safeParse(Array.isArray(versions) ? versions[0] : null);
  if (!latest.success) throw new GitLabError("GITLAB_MR_INCOMPLETE");
  const current = latest.data;
  if (diffVersionId !== undefined && current.id !== diffVersionId) throw new GitLabError("GITLAB_MR_VERSION_CHANGED");
  // The version endpoint returns one immutable collection, not a server-paginated list.
  const { body } = await read(endpoint + "/" + current.id);
  if (!version.safeParse(body).success || !Array.isArray(body.diffs) || body.diffs.length !== Number(body.real_size)) {
    throw new GitLabError("GITLAB_MR_INCOMPLETE");
  }
  if (Object.keys(current).some((key) => current[key] !== body[key])) throw new GitLabError("GITLAB_MR_VERSION_CHANGED");
  const offset = (page - 1) * 8;
  if (page > 1 && offset >= body.diffs.length) throw new GitLabError("GITLAB_PAGE_INVALID");
  const hasMore = offset + 8 < body.diffs.length;
  if (hasMore && page >= maxPage) throw new GitLabError("GITLAB_PAGE_LIMIT");
  return {
    identity: { iid, page, diffVersionId: current.id, headSha: current.head_commit_sha,
      baseSha: current.base_commit_sha, startSha: current.start_commit_sha },
    rows: body.diffs.slice(offset, offset + 8),
    paging: hasMore ? { nextPage: page + 1 } : {},
  };
}

function label(context, value, limit = 260) {
  return typeof value === "string" ? cleanText(value, context.token).slice(0, limit) : undefined;
}

function summary(context, row, kind) {
  const projectUrl = context.config.origin + "/" + context.config.projectPath;
  if (kind === "merge_requests") {
    const iid = id.parse(row.iid);
    return {
      iid, title: label(context, row.title), state: label(context, row.state), draft: row.draft === true,
      sourceBranch: label(context, row.source_branch), targetBranch: label(context, row.target_branch),
      sha: sha.safeParse(row.diff_refs?.head_sha ?? row.sha).data,
      updatedAt: label(context, row.updated_at), url: projectUrl + "/-/merge_requests/" + iid,
    };
  }
  const resourceId = id.parse(row.id);
  return kind === "pipelines" ? {
    id: resourceId, status: label(context, row.status), ref: label(context, row.ref),
    sha: sha.safeParse(row.sha).data, updatedAt: label(context, row.updated_at),
    url: projectUrl + "/-/pipelines/" + resourceId,
  } : {
    id: resourceId, pipelineId: id.safeParse(row.pipeline?.id).data, status: label(context, row.status),
    name: label(context, row.name), stage: label(context, row.stage),
    sha: sha.safeParse(row.commit?.id ?? row.pipeline?.sha).data,
    failureReason: label(context, row.failure_reason), url: projectUrl + "/-/jobs/" + resourceId,
  };
}

export function registerGitLab(server, config, { active, range, lineSlice, reply, approvedPath = shareablePath },
  { getToken = readCredential, fetchRemote = fetch } = {}) {
  function requireSnapshot(expected) {
    let snapshot;
    try {
      snapshot = active();
    } catch {
      throw new GitLabError("GITLAB_SNAPSHOT_UNAVAILABLE");
    }
    if (!snapshot?.snapshotId) throw new GitLabError("GITLAB_SNAPSHOT_UNAVAILABLE");
    if (expected !== undefined && expected !== snapshot.snapshotId) throw new GitLabError("GITLAB_SNAPSHOT_MISMATCH");
    return snapshot;
  }
  const names = [];
  let keychainRead;
  const register = (name, title, description, inputSchema, handler) => {
    names.push(name);
    server.registerTool(name, { title, description, inputSchema, annotations }, async (input) => {
      try {
        keychainRead ??= getToken(config).finally(() => { keychainRead = undefined; });
        const token = await keychainRead;
        if (!/^[a-zA-Z0-9_.~-]{12,256}$/u.test(token ?? "")) {
          throw new GitLabError("GITLAB_CREDENTIAL_UNAVAILABLE");
        }
        const read = gitLabReader(config, token, fetchRemote);
        const result = await handler({ read, token, config }, input);
        const payload = { source: "gitlab", project: config.projectPath, ...result };
        if ((await scanSecrets(config.gitleaks, JSON.stringify(payload, null, 2))).length) {
          throw new GitLabError("GITLAB_SENSITIVE_METADATA");
        }
        if (payload.snapshotId) requireSnapshot(payload.snapshotId);
        return reply(payload, Boolean(payload.error));
      } catch (error) {
        const code = error instanceof GitLabError ? error.message : "GITLAB_READ_FAILED";
        return reply({ error: code, message: messages[code] }, true);
      }
    });
  };

  register("gitlab_merge_requests", "查 GitLab 合并请求",
    "查询自建 GitLab 上的合并请求。传 iid 读取指定 MR 的详情和提交 SHA，留空则列出最近变动的 MR。返回来源是 GitLab。",
    z.object({
      iid: id.optional(), state: z.enum(["opened", "closed", "merged", "all"]).optional(), page: page.optional(),
    }).strict().refine((input) => input.iid === undefined || (input.state === undefined && input.page === undefined)),
    async (context, { iid, state = "all", page = 1 }) => {
      if (iid !== undefined) {
        const { body } = await context.read("/merge_requests/" + iid);
        const mr = summary(context, body, "merge_requests");
        if (mr.iid !== iid || body.target_project_id !== config.projectId) {
          throw new GitLabError("GITLAB_READ_FAILED");
        }
        const description = await redactBody(context, label(context, body.description, 4000) ?? "");
        return { mergeRequest: { ...mr, description: description.text.slice(0, 1200),
          descriptionTruncated: (body.description?.length ?? 0) > 1200 } };
      }
      const per_page = 12;
      const result = await context.read("/merge_requests", {
        query: { page, per_page, state, order_by: "updated_at", sort: "desc" },
      });
      const paging = paginate(result, page, per_page);
      return { mergeRequests: result.body.map((row) => summary(context, row, "merge_requests")), ...paging };
    });

  register("gitlab_merge_request_diff", "查 GitLab 合并请求的改动",
    "按 iid 和页码查询远端 MR 改动文件。传 path 读取同一页内一个获准共享文件的补丁。翻页或读补丁时传清单中的 snapshotId 和 diffVersionId，分段续读还须沿用 page 和返回的行列。",
    z.object({
      iid: id, page: page.optional(), diffVersionId: id.optional(), path: z.string().refine(approvedPath).optional(),
      snapshotId: z.string().regex(SNAPSHOT_ID).optional(), ...range,
    }).strict().refine((input) => input.path !== undefined
      || (input.startLine === undefined && input.startColumn === undefined && input.endLine === undefined)),
    async (context, input) => {
      const snapshot = requireSnapshot(input.snapshotId);
      const { path } = input;
      if ((path || input.page > 1) && (!input.snapshotId || !input.diffVersionId)) {
        throw new GitLabError("GITLAB_MR_VERSION_REQUIRED");
      }
      const { identity, rows, paging } = await readVersionPage(context, input);
      const visible = rows.filter((row) =>
        [row.old_path, row.new_path].every((file) => approvedPath(file) && snapshot.byPath.has(file)));
      if (!path) {
        return {
          ...identity, snapshotId: snapshot.snapshotId, restrictedFileCount: rows.length - visible.length,
          files: visible.map((row) => ({
            path: row.new_path, oldPath: row.old_path, added: row.new_file, deleted: row.deleted_file,
            renamed: row.renamed_file, diffAvailable: Boolean(row.diff) && !row.collapsed && !row.too_large,
          })), ...paging,
        };
      }
      const file = visible.find((row) => row.new_path === path);
      if (!file?.diff || file.collapsed || file.too_large) throw new GitLabError("GITLAB_MR_FILE_UNAVAILABLE");
      const patch = await redactBody(context, file.diff);
      return { ...identity, path, snapshotId: snapshot.snapshotId, redacted: patch.redacted,
        sha256: sha256(patch.text), ...lineSlice(patch.text, input) };
    });

  register("gitlab_ci", "查 GitLab 流水线或任务",
    "默认列出项目流水线。传 mrIid 查某条 MR 的流水线，传 commitSha 查某个提交的流水线，传 pipelineId 查该流水线里的任务。传 status 按状态筛选当前页并保留续页信息。",
    z.object({
      mrIid: id.optional(), commitSha: sha.optional(), pipelineId: id.optional(),
      status: z.enum(["created", "waiting_for_resource", "preparing", "pending", "running", "success",
        "failed", "canceled", "skipped", "manual", "scheduled"]).optional(),
      page: page.optional(),
    }).strict().refine((input) => [input.mrIid, input.commitSha, input.pipelineId].filter(Boolean).length <= 1),
    async (context, { mrIid, commitSha, pipelineId, status, page = 1 }) => {
      const per_page = 20;
      const byJobs = pipelineId !== undefined;
      const byMr = mrIid !== undefined;
      const resource = byJobs ? "/pipelines/" + pipelineId + "/jobs"
        : byMr ? "/merge_requests/" + mrIid + "/pipelines" : "/pipelines";
      const result = await context.read(resource, {
        query: { page, per_page, sha: commitSha, status: byJobs || byMr ? undefined : status },
      });
      const paging = paginate(result, page, per_page);
      const kind = byJobs ? "jobs" : "pipelines";
      return {
        mrIid, commitSha, pipelineId,
        [kind]: result.body.filter((row) => !status || row.status === status).map((row) => summary(context, row, kind)),
        ...paging,
      };
    });

  register("gitlab_job_log", "读 GitLab CI 任务日志",
    "传 GitLab jobId 读取单个任务状态、提交 SHA 和脱敏日志。默认读末尾 40 行。要定位或继续读取，传 startLine、startColumn、endLine。",
    z.object({ jobId: id, ...range }).strict(),
    async (context, input) => {
      const jobPath = "/jobs/" + input.jobId;
      const [details, trace] = await Promise.all([
        context.read(jobPath), context.read(jobPath + "/trace", { trace: true }),
      ]);
      const job = summary(context, details.body, "jobs");
      if (job.id !== input.jobId) throw new GitLabError("GITLAB_READ_FAILED");
      const log = await redactBody(context, trace.body);
      const readTail = input.startLine === undefined && input.startColumn === undefined && input.endLine === undefined;
      const lines = readTail ? log.text.split("\n").length - Number(log.text.endsWith("\n")) : 0;
      const logRange = readTail ? { startLine: Math.max(1, lines - 39) } : input;
      return { job, redacted: log.redacted, ...lineSlice(log.text, logRange) };
    });
  return names;
}
