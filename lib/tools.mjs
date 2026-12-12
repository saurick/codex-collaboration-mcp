import { spawnSync } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import { pagination } from "./pagination.mjs";
import { gitSha } from "./git-objects.mjs";
import {
  frozenFileStat, layers, MAX_FILE_BYTES, MAX_PATCH_BYTES, patchPath, pathWithin,
  readFrozen, relativePath, SNAPSHOT_ID, textFile,
} from "./policy.mjs";

const maxRangeLines = 200;
const maxRangeBytes = 5500;
const maxSearchResults = 40;
const maxSearchBytes = 24 * 1024;
const identifier = z.string().regex(SNAPSHOT_ID).describe("repo_snapshot 返回的快照 ID");
const repositoryPath = z.string().max(400).refine(relativePath).describe("仓库相对路径，使用 / 分隔");
const lineNumber = z.number().int().min(1).max(MAX_PATCH_BYTES);
const range = {
  startLine: lineNumber.optional().describe("起始行，含该行，默认 1"),
  startColumn: lineNumber.optional().describe("起始行的字符列，从 1 开始，续读时用 nextStartColumn"),
  endLine: lineNumber.optional().describe("结束行，含该行，默认到文件末尾或本次上限"),
};
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function reply(payload, isError = false) {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], ...(isError ? { isError } : {}) };
}

function clip(text, budget) {
  if (Buffer.byteLength(text) <= budget && Buffer.byteLength(JSON.stringify(text)) - 2 <= budget) {
    return { text, clipped: false };
  }
  let length = 0;
  let bytes = 0;
  for (const character of text) {
    bytes += Buffer.byteLength(JSON.stringify(character)) - 2;
    if (bytes > budget) break;
    length += character.length;
  }
  return { text: text.slice(0, length), clipped: true };
}

function* fileLines(text) {
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline + 1;
    yield text.slice(start, end);
    start = end;
  }
}

function offsetAtColumn(line, column) {
  for (let offset = 0; offset < line.length; column--) {
    if (column === 1) return offset;
    offset += line.codePointAt(offset) > 0xffff ? 2 : 1;
  }
  return -1;
}

function lineSlice(text, { startLine = 1, startColumn = 1, endLine = undefined }) {
  if (endLine !== undefined && endLine < startLine) return { error: "INVALID_LINE_RANGE" };
  const requestedEnd = endLine ?? Infinity;
  const lastAllowed = Math.min(requestedEnd, startLine + maxRangeLines - 1);
  let available = maxRangeBytes;
  const batch = [];
  let totalLines = 0;
  let last = startLine - 1;
  let clippedLine;
  let next;
  for (const current of fileLines(text)) {
    const actual = ++totalLines;
    if (actual < startLine || actual > requestedEnd || next) continue;
    if (actual > lastAllowed) {
      next = { nextStartLine: actual, nextStartColumn: 1 };
      continue;
    }
    const column = actual === startLine ? startColumn : 1;
    const offset = offsetAtColumn(current, column);
    if (offset < 0) return { error: "START_COLUMN_OUT_OF_RANGE", startLine, startColumn };
    const line = clip(current.slice(offset), available);
    if (line.clipped && batch.length) {
      next = { nextStartLine: actual, nextStartColumn: column };
      continue;
    }
    batch.push(line.text);
    last = actual;
    if (line.clipped) {
      clippedLine = actual;
      next = { nextStartLine: actual, nextStartColumn: column + Array.from(line.text).length };
      continue;
    }
    available -= Buffer.byteLength(JSON.stringify(line.text)) - 2;
  }
  if (startLine > Math.max(1, totalLines)) return { error: "START_LINE_OUT_OF_RANGE", totalLines };
  if (totalLines === 0 && startColumn !== 1) return { error: "START_COLUMN_OUT_OF_RANGE", startLine, startColumn };
  return {
    startLine, startColumn, endLine: last, totalLines, text: batch.join(""),
    truncated: Boolean(next),
    ...next,
    ...(clippedLine === undefined ? {} : { clippedLine }),
  };
}

function readSource(snapshot, request) {
  const file = snapshot.byPath.get(request.path)?.source;
  if (!file) return { path: request.path, error: "SOURCE_PATH_UNAVAILABLE" };
  const text = textFile(readFrozen(snapshot.root, `source/${request.path}`, MAX_FILE_BYTES, file));
  return { path: request.path, sha256: file.sha256, ...lineSlice(text, request) };
}

function readDiff(snapshot, request) {
  const { path: file, layer } = request;
  const entry = snapshot.byPath.get(file)?.[layer];
  if (!entry) return { path: file, layer, error: "DIFF_PATH_UNAVAILABLE" };
  const text = textFile(readFrozen(snapshot.root, patchPath(layer, file, entry), MAX_PATCH_BYTES, entry));
  return { path: file, layer, status: entry.status, sha256: entry.sha256, ...lineSlice(text, request) };
}

function rgMatches(snapshot, candidates, query, ripgrep) {
  const paths = candidates.map((row) => {
    frozenFileStat(snapshot.root, `source/${row.path}`, row.source.bytes);
    return `./${row.path}`;
  });
  const result = spawnSync(ripgrep, [
    "--no-config", "--case-sensitive", "--fixed-strings", "--files-with-matches", "--text",
    "--null", "--", query, ...paths,
  ], {
    cwd: path.join(snapshot.root, "source"), encoding: "utf8", timeout: 3000, maxBuffer: 2 * 1024 * 1024,
    env: { PATH: process.env.PATH, LC_ALL: "C" },
  });
  if (result.status !== 0 && result.status !== 1) throw new Error("Source search failed.");
  return new Set(result.stdout.split("\0").filter(Boolean));
}

function search(snapshot, { query, pathPrefix, limit = 20, cursor }, ripgrep, paging) {
  const key = JSON.stringify([query, pathPrefix]);
  const start = paging.offset(snapshot, key, cursor);
  if (!start) return { error: "SEARCH_CURSOR_INVALID" };
  const candidates = snapshot.manifest.files.filter((row) => row.source && (!pathPrefix || pathWithin(row.path, pathPrefix)));
  const matches = [];
  let usedBytes = 0;
  const deadline = Date.now() + 6500;
  const more = (truncationReason, index, line = 1) => ({
    matches, truncationReason, ...paging.nextPage(snapshot, key, { index, line }, true),
  });
  for (let from = start.index; from < candidates.length; from += 256) {
    if (from > start.index && Date.now() > deadline) return more("SEARCH_TIME_LIMIT", from);
    const chunk = candidates.slice(from, from + 256);
    const hits = rgMatches(snapshot, chunk, query, ripgrep);
    for (const [i, row] of chunk.entries()) {
      // A negative search result is evidence too. Check bytes even when a term disappeared.
      const bytes = readFrozen(snapshot.root, `source/${row.path}`, MAX_FILE_BYTES, row.source);
      if (!hits.has(`./${row.path}`)) continue;
      const text = textFile(bytes);
      let lineNumber = 0;
      for (const line of fileLines(text)) {
        lineNumber++;
        if (from + i === start.index && lineNumber < (start.line ?? 1)) continue;
        const matchAt = line.indexOf(query);
        if (matchAt < 0) continue;
        if (matches.length >= limit) return more("RESULT_LIMIT", from + i, lineNumber);
        const snippetStart = Math.max(0, matchAt - 80);
        const snippet = clip(line.slice(snippetStart).replace(/\r?\n$/u, ""), 430);
        const hit = {
          path: row.path, line: lineNumber, snippet: snippet.text, clipped: snippet.clipped || snippetStart > 0,
        };
        usedBytes += Buffer.byteLength(JSON.stringify(hit)) + 1;
        if (usedBytes > maxSearchBytes) return more("BYTE_LIMIT", from + i, lineNumber);
        matches.push(hit);
      }
    }
  }
  return { matches, truncated: false };
}

function summarize(snapshot, { view = "changes", pathPrefix, changeOffset, sourceOffset, limit = 25, expectedHead }, tools) {
  if (view === "source" ? changeOffset !== undefined : sourceOffset !== undefined) {
    return { view, error: "OFFSET_VIEW_MISMATCH" };
  }
  const all = snapshot.manifest.files;
  const sources = all.filter((row) => row.source);
  const metadata = {
    view, head: snapshot.manifest.head, capturedAt: snapshot.manifest.capturedAt,
    snapshotKind: snapshot.manifest.snapshotKind ?? "worktree",
    headMatches: expectedHead === undefined ? null : expectedHead === snapshot.manifest.head,
    tools, sourceFiles: sources.length, excluded: snapshot.manifest.excluded,
  };
  if (view === "source") {
    const offset = sourceOffset ?? 0;
    const selection = pathPrefix ? sources.filter((row) => pathWithin(row.path, pathPrefix)) : sources;
    const page = selection.slice(offset, offset + limit);
    const next = offset + page.length;
    return {
      ...metadata, filteredSources: selection.length, sourceOffset: offset,
      sources: page.map((row) => row.path), truncated: next < selection.length,
      ...(next < selection.length ? { nextSourceOffset: next } : {}),
    };
  }

  const changed = all.filter((row) => row.staged || row.working);
  const selection = pathPrefix ? changed.filter((row) => pathWithin(row.path, pathPrefix)) : changed;
  const offset = changeOffset ?? 0;
  const page = selection.slice(offset, offset + limit);
  const next = offset + page.length;
  return {
    ...metadata, changedPaths: changed.length,
    stagedPaths: changed.filter((row) => row.staged).length,
    workingPaths: changed.filter((row) => row.working).length,
    untrackedPaths: changed.filter((row) => row.working?.status === "untracked").length,
    deletedPaths: changed.filter((row) => row.staged?.status === "deleted" || row.working?.status === "deleted").length,
    filteredChanges: selection.length, changeOffset: offset,
    changes: page.map((row) => ({ path: row.path, staged: row.staged?.status ?? null, working: row.working?.status ?? null })),
    truncated: next < selection.length,
    ...(next < selection.length ? { nextChangeOffset: next } : {}),
  };
}

// The host owns snapshot selection and decides whether to expose local history.
// Extension tools registered through register share the same identity check.
export function registerRepositoryTools(server, { selectSnapshot, history, ripgrep = "rg", maxOffset = Number.MAX_SAFE_INTEGER, extraTools = [], folder = false }) {
  const paging = pagination();
  const tools = [];
  const cursor = z.uuid().optional().describe("同一快照和查询条件上一页返回的 nextCursor");
  const offset = z.number().int().min(0).max(maxOffset);
  const register = (name, title, description, schema, handler) => {
    tools.push(name);
    server.registerTool(name, { title, description, inputSchema: z.object(schema).strict(), annotations }, async (input) => {
      let snapshot;
      try {
        snapshot = await selectSnapshot(input.snapshotId);
        if (typeof snapshot?.snapshotId !== "string" || !SNAPSHOT_ID.test(snapshot.snapshotId)) {
          throw new Error("Invalid snapshot selection.");
        }
      } catch {
        return reply({ error: "SNAPSHOT_UNAVAILABLE", message: "当前快照不可读取，请稍后重试。" }, true);
      }
      const { snapshotId } = snapshot;
      if (input.snapshotId !== undefined && input.snapshotId !== snapshotId) {
        return reply({ error: "SNAPSHOT_MISMATCH", snapshotId, message: "请重新读取仓库摘要后使用当前版本。" }, true);
      }
      try {
        const result = await handler(snapshot, input);
        return reply({ ...result, snapshotId }, Boolean(result.error));
      } catch {
        return reply({ snapshotId, error: "SNAPSHOT_READ_FAILED", message: "快照内容读取失败，请检查本机快照。" }, true);
      }
    });
  };

  register("repo_snapshot", "仓库版本、源码目录与本地变更", "获取快照 ID、类型、采集时间、工具列表与基准提交。核对 expectedHead 及 snapshotId 后再取证。source 按路径分页列出获准源码、测试和文档，默认 changes 分页列出暂存区和工作区改动。可用 pathPrefix 缩小范围。", {
    expectedHead: z.string().regex(gitSha).optional().describe("调用方预期的基线 SHA，headMatches 只核对基线，工作区仍须核对快照 ID"),
    snapshotId: identifier.optional(), pathPrefix: repositoryPath.optional(),
    view: folder ? z.literal("source").optional() : z.enum(["changes", "source"]).optional().describe("默认 changes 查看变更，source 查看当前文件目录"),
    changeOffset: offset.optional().describe("changes 视图的起始偏移，续页使用 nextChangeOffset"),
    sourceOffset: offset.optional().describe("source 视图的起始偏移，续页使用 nextSourceOffset"),
    limit: z.number().int().min(1).max(40).optional(),
  }, (snapshot, input) => summarize(snapshot, folder ? { ...input, view: "source" } : input, [...tools, ...extraTools]));

  register("search_source", "搜索项目源码", "按区分大小写的字面文本查找源码、测试及文档，返回路径、行号和片段。可用 pathPrefix 缩小搜索范围，有 nextCursor 时用 cursor 续查。", {
    snapshotId: identifier,
    query: z.string().min(1).max(160).refine((value) => !/[\u0000\r\n]/u.test(value)),
    pathPrefix: repositoryPath.optional(),
    cursor, limit: z.number().int().min(1).max(maxSearchResults).optional(),
  }, (snapshot, input) => search(snapshot, input, ripgrep, paging));

  register("read_source", "按行和列读取项目文件", "批量读取快照中当前文件的原文。可指定起止行和起始列，截断时用 nextStartLine 和 nextStartColumn 续读。", {
    snapshotId: identifier,
    files: z.array(z.object({ path: repositoryPath, ...range }).strict()).min(1).max(4),
  }, (snapshot, { files }) => ({ files: files.map((file) => readSource(snapshot, file)) }));

  if (!folder) register("read_diff", "按文件查看本地差异", "读取一个文件中选定层的统一差异。staged 表示 HEAD 到暂存区，working 表示暂存区到工作区并包含未跟踪文件。行列使用补丁坐标，截断时用 nextStartLine 和 nextStartColumn 续读。", {
    snapshotId: identifier, path: repositoryPath, layer: z.enum(layers), ...range,
  }, readDiff);

  if (history && !folder) {
    const sha = z.string().regex(gitSha).describe("完整提交 SHA，从 list_commits 获取");
    const limit = z.number().int().min(1).max(16).optional();
    register("list_commits", "查看已提交的本地历史", "从同一快照的 HEAD 按拓扑顺序列出可核实的获准提交。空页带 nextCursor 时继续读取。", {
      snapshotId: identifier, cursor, limit,
    }, history.list);
    register("read_commit_diff", "读取已提交补丁", "按完整 SHA 查看获准的改动路径。指定 path 时读取该文件的统一补丁。合并比较第一父提交，根提交比较空树。", {
      snapshotId: identifier, sha, path: repositoryPath.optional(), cursor, limit, ...range,
    }, (snapshot, input) => history.diff(snapshot, input, lineSlice));
    register("read_commit_source", "读取提交时的文件原文", "按完整 SHA 和相对路径读取提交树中获准的文件，可按返回的行列续读。pendingVisibility 时先用 cursor 续查可读性。", {
      snapshotId: identifier, sha, path: repositoryPath, cursor, ...range,
    }, (snapshot, input) => history.readSource(snapshot, input, lineSlice));
  }

  return { register, identifier, repositoryPath, range, readSource, readDiff, lineSlice, reply };
}
