import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildFixture, removeFixture } from "./fixture.mjs";
import { writeSnapshotView } from "codex-collaboration-mcp/viewer";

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
  assert.equal(newPatch.sha256, digest(newPatch.text));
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

test("exports the authorized snapshot metadata without source text or an overwrite", (t) => {
  const f = setup(t);
  const { snapshotId } = snapshot(f);
  const report = path.join(f.root, "snapshot.html");
  const input = [cli, "visualize", f.configPath, report, snapshotId];
  execFileSync(process.execPath, input);
  const html = readFileSync(report, "utf8");
  const parsed = JSON.parse(html.match(/<script id="snapshot-data" type="application\/json">([\s\S]*?)<\/script>/u)[1]);
  assert.equal(parsed.snapshotId, snapshotId);
  assert.equal(parsed.head, f.head);
  assert.deepEqual(parsed.files.map((row) => row.path), ["src/limits.js", "src/long.txt", "src/note.txt"]);
  assert.equal(parsed.files[0].staged, "modified");
  assert.equal(parsed.files[0].working, "modified");
  assert.equal(parsed.excluded.secretScan, 1);
  assert.equal(html.includes(f.marker), false);
  assert.equal(html.includes(f.repositoryRoot), false);
  assert.equal(statSync(report).mode & 0o077, 0);
  assert.equal(spawnSync(process.execPath, input).status, 1);
  assert.equal(readFileSync(report, "utf8") === html, true);
});

test("escapes browser control characters in report metadata", (t) => {
  const f = setup(t);
  const report = path.join(f.root, "escaped.html");
  const hostileName = "src/</script><script>invalid</script>.js";
  writeSnapshotView({ snapshotId: "a".repeat(64), manifest: {
    head: f.head, capturedAt: "2026-01-01T00:00:00Z",
    files: [{ path: hostileName, working: { status: "added" } }],
  } }, report, { title: "Test snapshot" });
  const html = readFileSync(report, "utf8");
  assert.equal(html.includes(hostileName), false);
  const json = html.match(/<script id="snapshot-data" type="application\/json">([\s\S]*?)<\/script>/u)[1];
  assert.equal(JSON.parse(json).files[0].path, hostileName);
  const script = html.match(/<script id="snapshot-app">([\s\S]+?)<\/script>/u)[1];
  assert.ok(html.includes("'sha256-" + createHash("sha256").update(script).digest("base64") + "'"));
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

test("keeps the repository byte limit independent of internal source and patch prefixes", async (t) => {
  const f = setup(t);
  const file = "src/" + "a".repeat(190) + "/" + "b".repeat(200) + "/a.js";
  assert.equal(Buffer.byteLength(file), 400);
  f.write(file, "permitted\n");
  f.write(file + "x", "outside the byte limit\n");
  const { snapshotId } = snapshot(f);
  const client = await connect(t, f);
  const source = await call(client, "read_source", { snapshotId, files: [{ path: file }] });
  assert.equal(source.files[0].text, "permitted\n");
  const patch = await call(client, "read_diff", { snapshotId, path: file, layer: "working" });
  assert.match(patch.text, /\+permitted/u);
  const { sources } = await call(client, "repo_snapshot", { view: "source", snapshotId });
  assert.ok(!sources.includes(file + "x"));
});
