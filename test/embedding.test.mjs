import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { capture, historyReader, loadConfig, registerRepositoryTools, snapshotSelector } from "codex-collaboration-mcp";
import { captureWorktree, scannerVersion, scanSnapshot, writeEntry } from "codex-collaboration-mcp/capture";
import { loadSnapshot, sha256 } from "codex-collaboration-mcp/files";
import { git } from "codex-collaboration-mcp/git";
import { buildFixture, removeFixture } from "./fixture.mjs";

function setup(t) {
  const f = buildFixture(mkdtempSync(path.join(os.tmpdir(), "embedded-mcp-")));
  t.after(() => removeFixture(f.root));
  return f;
}

test("an embedded service shares snapshot checks with extensions and opts into history explicitly", async (t) => {
  const f = setup(t);
  const config = loadConfig(f.configPath);
  const first = capture(config);
  f.write(f.file, f.code(37));
  const live = capture(config);
  const pinned = snapshotSelector(config, first.snapshotId);
  const active = snapshotSelector(config);
  assert.equal(git(f.repositoryRoot, ["rev-parse", "HEAD"]).toString().trim(), live.head);
  assert.throws(() => loadSnapshot(active().root, { allows: config.allows }), /Invalid snapshot manifest/u);
  assert.throws(() => loadSnapshot(active().root, { ...config, allows: () => false }), /Invalid snapshot path/u);

  const server = new McpServer({ name: "fixture", version: "1" });
  const unknown = "e".repeat(64);
  const { register, identifier, readSource } = registerRepositoryTools(server, {
    selectSnapshot: (id) => id === unknown ? undefined : id === first.snapshotId ? pinned() : active(),
    maxOffset: 12,
  });
  let calls = 0;
  register("sample", "Sample", "Read a sample", { snapshotId: identifier }, async (snapshot) => {
    calls++;
    return { ...readSource(snapshot, { path: f.file }), snapshotId: "untrusted" };
  });
  register("broken", "Broken", "Unavailable", {}, async () => { throw new Error("private diagnostic"); });
  const client = new Client({ name: "fixture", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(left), client.connect(right)]);
  const request = (name, args = {}) => client.callTool({ name, arguments: args });
  const data = (result) => JSON.parse(result.content[0].text);
  const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, ["broken", "read_diff", "read_source", "repo_snapshot", "sample", "search_source"]);
  assert.equal(data(await request("repo_snapshot")).snapshotId, live.snapshotId);
  assert.equal((await request("repo_snapshot", { changeOffset: 13 })).isError, true);
  const prior = data(await request("sample", { snapshotId: first.snapshotId }));
  assert.equal(prior.snapshotId, first.snapshotId);
  assert.equal(prior.sha256, sha256(f.code(29)));
  assert.equal(prior.text, f.code(29));
  const mismatch = await request("sample", { snapshotId: "0".repeat(64) });
  assert.equal(mismatch.isError, true);
  assert.equal(data(mismatch).error, "SNAPSHOT_MISMATCH");
  assert.equal(data(await request("sample", { snapshotId: unknown })).error, "SNAPSHOT_UNAVAILABLE");
  assert.equal(calls, 1);
  const denied = await request("read_diff", { snapshotId: live.snapshotId, path: "src/ignored.txt", layer: "working" });
  assert.equal(denied.isError, true);
  assert.equal(data(denied).error, "DIFF_PATH_UNAVAILABLE");
  const broken = await request("broken");
  assert.equal(broken.isError, true);
  assert.equal(data(broken).error, "SNAPSHOT_READ_FAILED");
  assert.ok(!broken.content[0].text.includes("private diagnostic"));
});

test("a host can restrict capture and detect changes before publishing", (t) => {
  const f = setup(t);
  const stage = mkdtempSync(path.join(f.root, "candidate-"));
  const view = captureWorktree(f.repositoryRoot, stage, { allows: (file) => file === f.file });
  assert.deepEqual([...view.rows.keys()], [f.file]);
  view.verify();
  f.write(f.file, "changed during review\n");
  assert.throws(view.verify, /Source changed/u);
  assert.throws(() => writeEntry(stage, "source/../outside", Buffer.from("invalid")), /Invalid snapshot entry/u);
});

test("hosts use the configured scanner for version and findings, with explicit exemptions only", (t) => {
  const f = setup(t);
  const stage = mkdtempSync(path.join(f.root, "candidate-"));
  const scanner = path.join(f.root, "fixture-scanner");
  writeFileSync(scanner, `#!/bin/sh
if [ "$1" = version ]; then echo 3.2.1; exit 0; fi
if [ -f source/hold.txt ]; then
  echo '[{"File":"source/hold.txt","RuleID":"hold"},{"File":"source/allowed.txt","RuleID":"checksum"}]'
else
  echo '[{"File":"source/allowed.txt","RuleID":"checksum"}]'
fi
exit 17
`, { mode: 0o700 });
  const rows = new Map(["hold.txt", "allowed.txt"].map((name) =>
    [name, { source: writeEntry(stage, "source/" + name, Buffer.from("sample")) }]));
  const options = { scanner, isExempt: (_, finding) => finding.RuleID === "checksum" };
  assert.equal(scannerVersion(options), "3.2.1");
  assert.deepEqual(scanSnapshot(stage, rows, options), {
    withheld: [{ path: "hold.txt", rules: ["hold"] }], exemptCount: 1,
  });
  assert.deepEqual([...rows.keys()], ["allowed.txt"]);
  assert.throws(() => historyReader(f.repositoryRoot, scanner), /scanner options/u);
  assert.throws(() => scannerVersion({ scanner: scanner + "-missing" }), /Gitleaks/u);
});
