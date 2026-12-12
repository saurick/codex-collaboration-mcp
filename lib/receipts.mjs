import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { captureWorktree, discardDraft, scanSnapshot, verifyPayload } from "./capture.mjs";
import { captureFolder } from "./folder.mjs";
import { directory, fileStat, MAX_FILE_BYTES, pathWithin, readRegular, sha256 } from "./policy.mjs";
import { snapshotSelector } from "./server.mjs";

const logLimit = 32 * 1024 * 1024;
const logStreams = ["stdout", "stderr"];

export function createReceiptRecorder({ schema, setScope, currentInput, observedEnvironment, validateSnapshot, outcomeOf }) {
  function logEntry(dir, id, stream, bytes, write = false) {
    const file = `${id}.${stream}.log`;
    if (write) writeFileSync(path.join(dir, file), bytes, { flag: "wx", mode: 0o600 });
    return { file, bytes: bytes.length, sha256: sha256(bytes) };
  }

  function readPrivate(dir, name, cap) {
    const file = fileStat(dir, name);
    if (!file || file.stat.uid !== BigInt(process.getuid()) || (file.stat.mode & 0o077n) !== 0n) {
      throw new Error(`回执文件权限或类型不符：${name}`);
    }
    return readRegular(file, cap);
  }

  function recordCheck(repo, target, check, evidence, env) {
    const [command, ...args] = check.command;
    const run = spawnSync(command, args, { cwd: repo, env, maxBuffer: logLimit, ...(check.timeoutMs && { timeout: check.timeoutMs }) });
    const processResult = { exitCode: run.status ?? null, signal: run.signal ?? null, errorCode: run.error?.code ?? null };
    const [stdout, stderr] = logStreams.map((stream) => run[stream] ?? Buffer.alloc(0));
    return {
      id: check.id, kind: check.kind, ...processResult, ...outcomeOf(repo, check, processResult, stdout, stderr),
      evidence, logs: [logEntry(target, check.id, "stdout", stdout, true), logEntry(target, check.id, "stderr", stderr, true)],
    };
  }

  function receiptState(checks, pending) {
    return checks.every(({ state }) => state === "passed") && pending.length === 0 ? "ready" : "incomplete";
  }

  async function recordAcceptanceReceipt(repo, planFile, output) {
    const { plan, target, environment, planSha256, env } = setScope(repo, planFile, output);
    const before = await currentInput(repo, plan);
    if (plan.snapshot) validateSnapshot(repo, plan, before.candidate, env);
    mkdirSync(target, { mode: 0o700 });
    const checks = plan.checks.map((check, index) => recordCheck(repo, target, check, before.evidence[index], env));
    const steady = await currentInput(repo, plan)
      .then((after) => isDeepStrictEqual(before, after) && isDeepStrictEqual(environment, observedEnvironment(repo, plan, env)))
      .catch(() => false);
    const status = steady ? receiptState(checks, plan.pending) : "stale";
    const receipt = {
      schema, status, ...(status === "stale" ? { reason: "candidate-or-environment-changed" } : {}),
      planSha256, candidate: before.candidate, environment, checks, pending: plan.pending,
    };
    writeFileSync(path.join(target, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    return receipt;
  }

  async function verifyAcceptanceReceipt(repo, planFile, output) {
    const { plan, target, environment, planSha256 } = setScope(repo, planFile, output);
    if (!plan.reuse) throw new Error("本计划的环境无法稳定核对，请重新验证。");
    directory(target);
    const receipt = JSON.parse(readPrivate(target, "receipt.json", MAX_FILE_BYTES));
    if (receipt.schema !== schema || receipt.status === "stale" || receipt.planSha256 !== planSha256
      || !isDeepStrictEqual(receipt.environment, environment) || !isDeepStrictEqual(receipt.pending, plan.pending)
      || !Array.isArray(receipt.checks) || receipt.checks.length !== plan.checks.length) {
      throw new Error("回执、验收计划或受测环境不一致，请按影响范围复验。");
    }
    const current = await currentInput(repo, plan);
    if (!isDeepStrictEqual(receipt.candidate, current.candidate)) throw new Error("受测工作区或快照已变化，请按影响范围复验。");
    for (const [index, check] of plan.checks.entries()) {
      const saved = receipt.checks[index];
      const [stdout, stderr] = logStreams.map((stream) => readPrivate(target, `${check.id}.${stream}.log`, logLimit));
      const processResult = { exitCode: saved.exitCode, signal: saved.signal, errorCode: saved.errorCode };
      const expected = {
        id: check.id, kind: check.kind, ...processResult, ...outcomeOf(repo, check, processResult, stdout, stderr),
        evidence: current.evidence[index], logs: [logEntry(target, check.id, "stdout", stdout), logEntry(target, check.id, "stderr", stderr)],
      };
      if (!isDeepStrictEqual(saved, expected)) throw new Error(`日志或证据已变化：${check.id}`);
    }
    if (receipt.status !== receiptState(receipt.checks, plan.pending)) throw new Error("回执状态与验证结果不一致。");
    return receipt;
  }
  return { recordAcceptanceReceipt, verifyAcceptanceReceipt };
}

const planSchema = z.strictObject({
  environment: z.string().trim().min(1),
  checks: z.array(z.strictObject({
    id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u),
    kind: z.enum(["check", "node"]),
    command: z.tuple([z.string().min(1)], z.string()),
    timeoutMs: z.number().int().min(100).max(3600000).default(120000),
  })).min(1),
  pending: z.array(z.string().min(1)).default([]),
  reuse: z.boolean().default(false),
}).refine(({ checks }) => new Set(checks.map(({ id }) => id)).size === checks.length);

function inspectOutcome(_root, check, { exitCode, signal, errorCode }, stdout) {
  const fail = (reason) => ({ state: "incomplete", reason, counts: null });
  if (signal || errorCode || exitCode !== 0) return fail(errorCode || signal || "child-exit");
  let counts = null;
  if (check.kind === "node") {
    const lines = stdout.toString("utf8").split(/\r?\n/u);
    counts = {};
    for (const key of ["tests", "pass", "fail", "cancelled", "skipped", "todo"]) {
      const values = lines.filter((line) => line.startsWith("# " + key + " ")).map((line) => line.slice(key.length + 3));
      if (values.length !== 1 || !/^\d+$/u.test(values[0]) || !Number.isSafeInteger(Number(values[0]))) return fail("invalid-summary");
      counts[key] = Number(values[0]);
    }
    if (!counts.tests || counts.tests !== counts.pass || counts.fail || counts.skipped || counts.cancelled || counts.todo) {
      return fail("incomplete-tests");
    }
  }
  return { state: "passed", reason: null, counts };
}

function environmentOf(root, plan, env) {
  const commands = plan.checks.map(({ command: [name] }) => {
    const dirs = name.includes("/") ? [root] : (env.PATH ?? "/usr/bin:/bin").split(path.delimiter);
    for (const dir of dirs) {
      const file = path.resolve(root, dir, name);
      const stat = statSync(file, { throwIfNoEntry: false, bigint: true });
      if (stat?.isFile() && (stat.mode & 0o111n)) return [realpathSync(file), String(stat.ino), String(stat.ctimeNs)];
    }
    return null;
  });
  return { node: process.version, platform: process.platform, arch: process.arch, target: plan.environment,
    sha256: sha256(JSON.stringify([commands, env.PATH, env.LANG, env.LC_ALL, env.TZ, env.CI, env.NODE_ENV, env.NODE_OPTIONS])) };
}

// Only an explicitly supplied private local plan may run commands. This is never an MCP tool.
export async function localReceipt(config, mode, filename, output) {
  const active = snapshotSelector(config);
  function setScope(root) {
    const file = path.join(realpathSync(path.dirname(path.resolve(filename))), path.basename(filename));
    const target = path.join(realpathSync(path.dirname(path.resolve(output))), path.basename(output));
    if ([file, target].some((p) => pathWithin(p, root) || pathWithin(p, config.stateDirectory))) {
      throw new Error("Keep plans and receipts outside the source and its private state.");
    }
    const source = fileStat(path.dirname(file), path.basename(file));
    if (!source || source.stat.uid !== BigInt(process.getuid()) || (source.stat.mode & 0o077n)) {
      throw new Error("Use a private plan owned by the current account.");
    }
    const plan = planSchema.parse(JSON.parse(readRegular(source, 65536).toString("utf8")));
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };
    // A parent Node runner marks workers as recursive. Each plan starts its own test process.
    delete env.NODE_TEST_CONTEXT;
    return { plan, target, environment: environmentOf(root, plan, env), planSha256: sha256(JSON.stringify(plan)), env };
  }
  function currentInput(root, plan) {
    const snapshot = active();
    const draft = mkdtempSync(path.join(realpathSync(tmpdir()), "collab-check-"));
    try {
      const view = config.folderRoots ? captureFolder(root, draft, config.folderRoots, config.allows)
        : captureWorktree(root, draft, config);
      const withheld = scanSnapshot(draft, view.rows).withheld;
      view.verify();
      if (withheld.length || view.head !== snapshot.manifest.head ||
        !isDeepStrictEqual([...view.rows.values()], snapshot.manifest.files)) {
        throw new Error("Unverified or changed input. Check the scope and refresh the snapshot.");
      }
      verifyPayload(snapshot.root, snapshot.manifest.files);
      const candidate = { snapshotId: snapshot.snapshotId, head: view.head, scopeId: config.scopeId };
      return { candidate, evidence: plan.checks.map(() => [candidate]) };
    } finally { discardDraft(draft); }
  }
  const methods = createReceiptRecorder({
    schema: "collaboration-receipt/v1", setScope, currentInput: async (...args) => currentInput(...args),
    observedEnvironment: environmentOf, outcomeOf: inspectOutcome,
  });
  const run = mode === "run" ? methods.recordAcceptanceReceipt : methods.verifyAcceptanceReceipt;
  return run(config.repositoryRoot, filename, output);
}
