import { accessSync, constants } from "node:fs";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export function doctor(mode = "git") {
  if (!["git", "folder", "chat"].includes(mode)) throw new Error("Expected git, folder or chat.");
  const commands = mode === "chat" ? [] : [
    ["rg", "--version"], ["gitleaks", "version"], ["gitleaks", "dir", "--help"],
    ...(mode === "git" ? [["git", "check-attr", "-h"], ["diff", "-u", "/dev/null", "/dev/null"]] : []),
  ];
  const missing = [];
  if (mode !== "chat") {
    const lock = process.platform === "darwin" ? "/usr/bin/lockf" : "/usr/bin/flock";
    try { accessSync(lock, constants.X_OK); } catch { missing.push(lock); }
  }
  for (const [name, ...args] of commands) {
    const cmd = spawnSync(name, args, { encoding: "utf8", timeout: 5000, env: { PATH: process.env.PATH, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" } });
    if (name === "git" ? !(cmd.stdout + cmd.stderr).includes("--source") : cmd.status !== 0) missing.push(name);
  }
  return { mode, ready: missing.length === 0, missing: [...new Set(missing)], node: process.version };
}

// Probe the same command a client would start. This never sends a Chat message.
export async function probeStdio({ command, args, snapshotId, expectedHead, env = {} }) {
  const client = new Client({ name: "collaboration-probe", version: "1" });
  const transport = new StdioClientTransport({
    command, args, env: { PATH: process.env.PATH, GIT_OPTIONAL_LOCKS: "0", ...env }, stderr: "ignore",
  });
  try {
    await client.connect(transport, { timeout: 10000 });
    const { tools } = await client.listTools();
    if (!tools.every((tool) => tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint === false)) {
      throw new Error("Unexpected tool permissions.");
    }
    const res = await client.callTool({ name: "repo_snapshot", arguments: { view: "source", limit: 1, snapshotId, expectedHead } });
    const meta = JSON.parse(res.content[0].text);
    if (res.isError || meta.error) throw new Error(meta.error || "Snapshot not available.");
    if (!Array.isArray(meta.tools) || (expectedHead && (meta.headMatches !== true || meta.head !== expectedHead))
      || !/^[a-f0-9]{64}$/u.test(meta.snapshotId) || (snapshotId && meta.snapshotId !== snapshotId)
      || JSON.stringify(meta.tools.slice().sort()) !== JSON.stringify(tools.map((t) => t.name).sort())) throw new Error("Profile or version mismatch.");
    const { sources, ...summary } = meta;
    if (!Array.isArray(sources) || (meta.sourceFiles > 0 && !sources.length)) throw new Error("Source index missing.");
    if (sources.length) {
      const raw = await client.callTool({ name: "read_source", arguments: { snapshotId: meta.snapshotId, files: [{ path: sources[0], endLine: 1 }] } });
      const entry = JSON.parse(raw.content[0].text);
      if (entry.snapshotId !== meta.snapshotId || !entry.files?.[0]?.sha256) throw new Error("Source readback failed.");
    }
    return { ...summary, ready: true, transport: "stdio", sourceRead: Boolean(sources.length) };
  } finally {
    await client.close();
  }
}
