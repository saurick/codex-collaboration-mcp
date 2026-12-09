import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildFixture, removeFixture } from "./fixture.mjs";

const cli = fileURLToPath(new URL("../bin/codex-collaboration-mcp.mjs", import.meta.url));
const readTools = [
  "list_commits", "read_commit_diff", "read_commit_source", "read_diff", "read_source",
  "repo_snapshot", "search_source",
];
const digest = (text) => createHash("sha256").update(text).digest("hex");

function setup(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "repo-mcp-test-"));
  t.after(() => removeFixture(directory));
  return buildFixture(directory);
}

function snapshot(fixture) {
  return JSON.parse(execFileSync(process.execPath, [cli, "snapshot", fixture.configPath], { encoding: "utf8" }));
}

async function connect(t, fixture, snapshotId) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, "serve", fixture.configPath, ...(snapshotId ? [snapshotId] : [])],
    stderr: "pipe",
  });
  const client = new Client({ name: "repository-contract-tests", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(transport);
  return client;
}

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  return JSON.parse(result.content[0].text);
}

test("publishes a scoped snapshot with source, two diff layers and commit history", async (t) => {
  const f = setup(t);
  const indexPath = path.join(f.repositoryRoot, ".git", "index");
  const indexHash = digest(readFileSync(indexPath));
  const workingStatus = f.git(["status", "--porcelain=v1"]);
  const active = snapshot(f);
  const { snapshotId } = active;
  assert.equal(active.head, f.head);
  assert.equal(active.excluded.secretScan, 1);

  const client = await connect(t, f);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), readTools);
  assert.ok(tools.every((tool) => tool.annotations.readOnlyHint && tool.annotations.destructiveHint === false));
  const firstPage = await call(client, "repo_snapshot", { view: "source", limit: 1 });
  const secondPage = await call(client, "repo_snapshot", {
    snapshotId, view: "source", sourceOffset: firstPage.nextSourceOffset,
  });
  assert.equal(firstPage.snapshotId, snapshotId);
  assert.deepEqual([...firstPage.sources, ...secondPage.sources], ["src/limits.js", "src/long.txt", "src/note.txt"]);

  const matches = await call(client, "search_source", { snapshotId, query: f.marker });
  assert.equal(matches.matches[0].path, f.file);
  assert.equal(matches.matches[0].line, 2);
  const changes = await call(client, "repo_snapshot", { snapshotId, pathPrefix: f.file });
  assert.deepEqual(changes.changes, [{ path: f.file, staged: "modified", working: "modified" }]);
  const current = (await call(client, "read_source", { snapshotId, files: [{ path: f.file }] })).files[0];
  assert.equal(current.text, f.code(29));
  assert.equal(current.sha256, digest(f.code(29)));

  const staged = await call(client, "read_diff", { snapshotId, path: f.file, layer: "staged" });
  const working = await call(client, "read_diff", { snapshotId, path: f.file, layer: "working" });
  assert.match(staged.text, /-export const limit = 17;\n\+export const limit = 23;/u);
  assert.match(working.text, /-export const limit = 23;\n\+export const limit = 29;/u);
  const newPatch = await call(client, "read_diff", { snapshotId, path: "src/note.txt", layer: "working" });
  assert.equal(newPatch.status, "untracked");
  assert.match(newPatch.text, /\+Only in the working tree/u);

  const commitments = await call(client, "list_commits", { snapshotId, limit: 1 });
  assert.equal(commitments.commits[0].sha, f.head);
  assert.equal(commitments.commits[0].subject, "Raise the fixture limit");
  const older = await call(client, "list_commits", { snapshotId, cursor: commitments.nextCursor });
  assert.equal(older.commits[0].sha, f.first);
  const frozen = await call(client, "read_commit_source", { snapshotId, sha: f.first, path: f.file });
  assert.equal(frozen.text, f.code(11));
  assert.equal(frozen.sha256, digest(f.code(11)));
  const committed = await call(client, "read_commit_diff", { snapshotId, sha: f.head, path: f.file });
  assert.equal(committed.comparison, "first-parent");
  assert.equal(committed.text.trimEnd(), f.git(["diff", "--no-ext-diff", "--no-textconv", f.first, f.head, "--", f.file]));
  const root = await call(client, "read_commit_diff", { snapshotId, sha: f.first, path: f.file });
  assert.equal(root.comparison, "empty-tree");
  assert.match(root.text, /\+export const limit = 11;/u);
  assert.equal(digest(readFileSync(indexPath)), indexHash);
  assert.equal(f.git(["status", "--porcelain=v1"]), workingStatus);
});

test("rejects out-of-scope paths and unreachable history, and resumes a long line", async (t) => {
  const f = setup(t);
  const { snapshotId } = snapshot(f);
  const client = await connect(t, f);
  const paths = ["unshared/note.txt", "src/exported-out/note.txt", "src/secret-scan.txt", "src/ignored.txt", "src/symlink.txt"];
  const blocked = await call(client, "read_source", { snapshotId, files: paths.slice(0, 4).map((path) => ({ path })) });
  assert.ok(blocked.files.every((item) => item.error === "SOURCE_PATH_UNAVAILABLE"));
  const symlink = await call(client, "read_source", { snapshotId, files: [{ path: paths[4] }] });
  assert.equal(symlink.files[0].error, "SOURCE_PATH_UNAVAILABLE");
  const traversal = await client.callTool({
    name: "read_source", arguments: { snapshotId, files: [{ path: "../outside" }] },
  });
  assert.equal(traversal.isError, true);
  const hidden = await call(client, "read_commit_source", { snapshotId, sha: f.first, path: paths[0] });
  assert.equal(hidden.error, "COMMIT_UNAVAILABLE");
  const alternate = f.git(["commit-tree", f.head + "^{tree}", "-p", f.first, "-m", "Alternate commit"]);
  const unreachable = await call(client, "read_commit_diff", { snapshotId, sha: alternate, path: f.file });
  assert.equal(unreachable.error, "COMMIT_UNAVAILABLE");

  const slice = (await call(client, "read_source", { snapshotId, files: [{ path: "src/long.txt", endLine: 1 }] })).files[0];
  assert.equal(slice.truncated, true);
  const tail = (await call(client, "read_source", { snapshotId, files: [{
    path: "src/long.txt", startLine: slice.nextStartLine, startColumn: slice.nextStartColumn, endLine: 1,
  }] })).files[0];
  assert.equal(slice.text + tail.text, "你🚀".repeat(1250) + "\n");
});

test("preserves pinned versions and rejects scope changes or corrupt payloads", async (t) => {
  const f = setup(t);
  const first = snapshot(f);
  assert.equal(snapshot(f).snapshotId, first.snapshotId);
  const pinned = await connect(t, f, first.snapshotId);
  const live = await connect(t, f);
  f.write(f.file, f.code(31));
  const second = snapshot(f);
  assert.notEqual(second.snapshotId, first.snapshotId);
  const old = await call(pinned, "read_source", { snapshotId: first.snapshotId, files: [{ path: f.file }] });
  assert.equal(old.files[0].text, f.code(29));
  const mismatch = await call(live, "read_source", { snapshotId: first.snapshotId, files: [{ path: f.file }] });
  assert.equal(mismatch.error, "SNAPSHOT_MISMATCH");
  assert.equal(mismatch.snapshotId, second.snapshotId);

  f.configure([f.file]);
  const excluded = spawnSync(process.execPath, [cli, "serve", f.configPath, first.snapshotId], { encoding: "utf8" });
  assert.equal(excluded.status, 1);
  const narrower = snapshot(f);
  const updated = await connect(t, f);
  const data = path.join(f.stateDirectory, "snapshots", narrower.snapshotId, "source", f.file);
  chmodSync(data, 0o600);
  writeFileSync(data, f.code(71));
  chmodSync(data, 0o400);
  const tamper = await call(updated, "read_source", { snapshotId: narrower.snapshotId, files: [{ path: f.file }] });
  assert.equal(tamper.error, "SNAPSHOT_READ_FAILED");
});
