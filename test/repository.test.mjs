import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  "list_commits", "read_commit_diff", "read_commit_source", "read_diff", "read_review_evidence", "read_source",
  "repo_snapshot", "review_change_index", "search_source", "verify_change_coverage",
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
  const search = await call(updated, "search_source", { snapshotId: narrower.snapshotId, query: "limit = 31" });
  assert.equal(search.error, "SNAPSHOT_READ_FAILED");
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

test("reports baseline checks and resumes a literal search without losing lines or changing scope", async (t) => {
  const f = setup(t);
  f.write("src/matches.txt", "need.le\nneed.le\nneed.le\n");
  f.write("src/more.txt", "need.le\n");
  const { snapshotId } = snapshot(f);
  const client = await connect(t, f);
  const meta = await call(client, "repo_snapshot", { expectedHead: f.head });
  assert.equal(meta.headMatches, true);
  assert.equal(meta.snapshotKind, "worktree");
  assert.deepEqual(meta.tools.sort(), readTools);
  assert.equal((await call(client, "repo_snapshot", { expectedHead: f.first })).headMatches, false);
  assert.equal((await call(client, "repo_snapshot")).headMatches, null);
  const input = { snapshotId, query: "need.le", limit: 2 };
  const first = await call(client, "search_source", input);
  assert.equal(first.truncationReason, "RESULT_LIMIT");
  const cursor = first.nextCursor;
  assert.ok(cursor);
  for (const mismatch of [{ query: "other" }, { pathPrefix: "src" }]) {
    assert.equal((await call(client, "search_source", { ...input, cursor, ...mismatch })).error, "SEARCH_CURSOR_INVALID");
  }
  const last = await call(client, "search_source", { ...input, cursor });
  assert.equal(last.truncated, false);
  assert.deepEqual([...first.matches, ...last.matches].map(({ path, line }) => [path, line]),
    [["src/matches.txt", 1], ["src/matches.txt", 2], ["src/matches.txt", 3], ["src/more.txt", 1]]);
  f.write("src/more.txt", "changed\n");
  const changed = snapshot(f);
  assert.equal((await call(client, "search_source", { ...input, cursor, snapshotId: changed.snapshotId })).error,
    "SEARCH_CURSOR_INVALID");
});

test("a shared change after sixteen withheld entries is reachable from all history queries", async (t) => {
  const f = setup(t);
  const visible = "src/zz.js";
  const binary = Array.from({ length: 16 }, (_, i) => "src/a" + i + ".js");
  f.git(["commit", "-qm", "baseline for pagination"]);
  for (const file of binary) f.write(file, Buffer.from([0, 1]));
  f.write(visible, "public change\n");
  f.git(["add", "--", ...binary, visible]);
  f.git(["commit", "-qm", "mixed commit"]);
  const sha = f.git(["rev-parse", "HEAD"]);
  for (const file of binary) f.write(file, "text again\n");
  f.git(["add", "--", ...binary]);
  f.git(["commit", "-qm", "restore text"]);
  const { snapshotId } = snapshot(f);
  const client = await connect(t, f);
  const history = await call(client, "list_commits", { snapshotId });
  assert.deepEqual(history.commits, []);
  assert.equal(history.truncated, true);
  const next = await call(client, "list_commits", { snapshotId, cursor: history.nextCursor });
  assert.equal(next.commits[0].sha, sha);
  assert.equal(next.commits[0].path, visible);
  assert.equal(next.commits[0].subject, undefined);
  const page = await call(client, "read_commit_diff", { snapshotId, sha });
  assert.deepEqual(page.files, []);
  assert.equal(page.sha, undefined);
  const diff = await call(client, "read_commit_diff", { snapshotId, sha, cursor: page.nextCursor });
  assert.deepEqual(diff.files, [{ path: visible, status: "added" }]);
  assert.equal(diff.truncated, false);
  const input = { snapshotId, sha, path: f.file };
  const pending = await call(client, "read_commit_source", input);
  assert.equal(pending.pendingVisibility, true);
  assert.equal(pending.text, undefined);
  assert.equal((await call(client, "read_commit_source", { ...input, cursor: pending.nextCursor })).text, f.code(23));
  assert.equal((await call(client, "read_commit_source", { ...input, cursor: page.nextCursor })).error, "HISTORY_CURSOR_INVALID");
});

test("captures both directions of a file and directory swap in both layers", async (t) => {
  const f = setup(t);
  const a = "src/module.js";
  const b = "src/group.js";
  f.write(a, "file A\n");
  f.write(b + "/child.js", "child B\n");
  f.git(["add", "--", a, b]);
  f.git(["commit", "-qm", "before swap"]);
  const remove = (file) => rmSync(path.join(f.repositoryRoot, file), { recursive: true });
  remove(a);
  remove(b);
  f.write(a + "/child.js", "child A\n");
  f.write(b, "file B\n");
  f.git(["add", "--", a, b]);
  remove(a);
  remove(b);
  f.write(a, "file A again\n");
  f.write(b + "/child.js", "child B again\n");
  const { snapshotId } = snapshot(f);
  const client = await connect(t, f);
  for (const [file, staged, working] of [
    [a, "-file A", "+file A again"], [a + "/child.js", "+child A", "-child A"],
    [b, "+file B", "-file B"], [b + "/child.js", "-child B", "+child B again"],
  ]) {
    for (const [layer, line] of [["staged", staged], ["working", working]]) {
      const patch = await call(client, "read_diff", { snapshotId, layer, path: file });
      assert.ok(patch.text?.includes(line), JSON.stringify({ file, layer, line, patch }));
      assert.equal(patch.sha256, digest(patch.text));
    }
  }
});

test("unresolved attribute rules block related captures and preserve the active snapshot", (t) => {
  const f = setup(t);
  snapshot(f);
  const oid = f.git(["rev-parse", "HEAD:.gitattributes"]);
  const conflict = (file) => execFileSync("git", ["-c", "diff.autoRefreshIndex=false", "update-index", "--index-info"], {
    cwd: f.repositoryRoot, env: { PATH: process.env.PATH, GIT_OPTIONAL_LOCKS: "0" },
    input: "0 " + "0".repeat(oid.length) + "\t" + file + "\n100644 " + oid + " 2\t" + file + "\n",
  });
  conflict("unshared/.gitattributes");
  const before = snapshot(f);
  assert.equal(before.head, f.head);
  for (const file of ["src/.gitattributes", ".gitattributes"]) {
    conflict(file);
    const result = spawnSync(process.execPath, [cli, "snapshot", f.configPath], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Gitattributes sharing rule/u);
    assert.equal(readFileSync(path.join(f.stateDirectory, "active"), "utf8").trim(), before.snapshotId);
    f.git(["update-index", "--force-remove", "--", file]);
  }
});

test("a historical file patch cannot include children of a same-named directory", async (t) => {
  const f = setup(t);
  const file = "src/swap";
  f.write(file, "parent\n");
  f.write(".gitattributes", file + "/child.js export-ignore\n");
  f.git(["add", file, ".gitattributes"]);
  f.git(["commit", "-qm", "initial file"]);
  rmSync(path.join(f.repositoryRoot, file));
  f.write(file + "/child.js", "excluded descendant\n");
  f.git(["add", file]);
  f.git(["commit", "-qm", "to directory"]);
  const removed = f.git(["rev-parse", "HEAD"]);
  rmSync(path.join(f.repositoryRoot, file), { recursive: true });
  f.write(file, "parent again\n");
  f.git(["add", file]);
  f.git(["commit", "-qm", "to file"]);
  const { snapshotId, head } = snapshot(f);
  const client = await connect(t, f);
  for (const [sha, status] of [[removed, "deleted"], [head, "added"]]) {
    const patch = await call(client, "read_commit_diff", { snapshotId, sha, path: file });
    assert.equal(patch.status, status);
    assert.match(patch.text, /parent/u);
    assert.doesNotMatch(patch.text, /child\.js|excluded descendant/u);
    assert.equal(patch.sha256, digest(patch.text));
  }
});
