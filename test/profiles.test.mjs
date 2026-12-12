import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { capture, doctor, initialize, loadConfig, manager, probeStdio, snapshotSelector } from "../lib/index.mjs";
import { localReceipt } from "../lib/receipts.mjs";
import { tunnel } from "../lib/tunnel.mjs";
import { buildFixture, removeFixture } from "./fixture.mjs";

const cli = fileURLToPath(new URL("../bin/codex-collaboration-mcp.mjs", import.meta.url));
function temp(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "collab-test-")));
  t.after(() => removeFixture(root));
  return root;
}

function folder(t) {
  const root = temp(t);
  const dir = path.join(root, "notes");
  const profile = path.join(root, "brief.json");
  mkdirSync(path.join(dir, "public"), { recursive: true });
  writeFileSync(path.join(dir, "public", "brief.md"), "Sample brief\n");
  writeFileSync(path.join(dir, "public", ".env"), "hidden");
  mkdirSync(path.join(dir, "public", "other.json.state"));
  writeFileSync(path.join(dir, "public", "other.json.state", "manifest.json"), "Other private profile");
  writeFileSync(path.join(dir, "public", "gitlab.token"), "Synthetic content");
  writeFileSync(path.join(dir, "unshared.txt"), "other");
  symlinkSync(path.join(dir, "unshared.txt"), path.join(dir, "public", "ref"));
  initialize(profile, "folder", dir, ["public", "public/brief.md"]);
  return { root, dir, config: loadConfig(profile) };
}

function probe(config, snapshotId, expectedHead) {
  return probeStdio({ command: process.execPath, args: [cli, "serve", config.profile], snapshotId, expectedHead });
}

test("chat has no file dependencies, folder only exposes the three read tools and no Git data", async (t) => {
  assert.equal(doctor("chat").ready, true);
  const { dir, root, config } = folder(t);
  assert.equal(statSync(config.profile).mode & 0o777, 0o600);
  assert.throws(() => initialize(config.profile, "folder", dir, ["public"]));
  assert.throws(() => initialize(path.join(dir, "inside"), "folder", dir, ["public"]));
  const result = capture(config, { forReview: true });
  assert.equal(result.snapshotKind, "folder");
  assert.equal(result.sourceFiles, 1);
  assert.equal(result.head, null);
  const info = await probe(config, result.snapshotId);
  assert.equal(info.ready, true);
  assert.deepEqual(info.tools.sort(), ["read_source", "repo_snapshot", "search_source"]);
  assert.ok(!JSON.stringify(info).includes("brief.md"));
  assert.throws(() => capture(config, { forReview: true, committed: true }), /Git/);
  mkdirSync(path.join(dir, "public", ".git"));
  assert.throws(() => capture(config), /Nested Git/);
  assert.throws(() => initialize(path.join(root, "inner"), "folder", path.join(dir, "public"), ["brief.md"]), /Git/);
});

test("state belongs to one profile and changes to the allow-list cannot revive excluded pins", (t) => {
  const { root, config } = folder(t);
  const old = capture(config, { forReview: true });
  const alias = path.join(root, "alias.json");
  copyFileSync(config.profile, alias);
  const other = loadConfig(alias);
  assert.throws(() => capture(other), /another profile/);
  assert.throws(() => snapshotSelector(other, old.snapshotId), /another profile/);
  const values = JSON.parse(readFileSync(config.profile));
  values.allowPaths = ["public/brief.md"];
  writeFileSync(config.profile, JSON.stringify(values));
  const narrowed = loadConfig(config.profile);
  const current = capture(narrowed, { forReview: true });
  assert.notEqual(current.snapshotId, old.snapshotId);
  assert.throws(() => snapshotSelector(narrowed)(old.snapshotId), /manifest/);
  assert.throws(() => manager(narrowed).activate(old.snapshotPath), /manifest/);
  assert.equal(manager(narrowed).revoke(narrowed.stateDirectory, old.snapshotId).status, "revoked");
});

test("Git versions stay distinct, pins survive switching, revocation blocks live reads and probe fails closed", async (t) => {
  const f = buildFixture(temp(t));
  const config = loadConfig(f.configPath);
  const first = capture(config, { forReview: true });
  const active = snapshotSelector(config);
  const clean = capture(config, { forReview: true, committed: true });
  assert.equal(clean.status, "pinned");
  assert.equal(active().snapshotId, first.snapshotId);
  assert.equal(active(clean.snapshotId).manifest.snapshotKind, "committed");
  assert.equal(capture(config, { forReview: true, committed: true }).scanReused, true);
  const initial = await probe(config, first.snapshotId, f.head);
  assert.equal(initial.tools.length, 10);
  assert.equal(initial.headMatches, true);
  await assert.rejects(probe(config, first.snapshotId, f.first), /mismatch/);
  f.write(f.file, f.code(41));
  const second = capture(config, { forReview: true });
  assert.equal(active(first.snapshotId).snapshotId, first.snapshotId);
  assert.throws(() => manager(config).revoke(f.stateDirectory, second.snapshotId), /another/);
  assert.equal(manager(config).revoke(f.stateDirectory, first.snapshotId).status, "revoked");
  assert.equal(active(first.snapshotId).snapshotId, second.snapshotId);
  await assert.rejects(probe(config, first.snapshotId), /SNAPSHOT_MISMATCH/);
  const values = JSON.parse(readFileSync(f.configPath));
  writeFileSync(f.configPath, JSON.stringify({ ...values, gitlab: true }));
  writeFileSync(path.join(f.stateDirectory, "gitlab.json"), JSON.stringify({
    origin: "https://gitlab.example.invalid", projectId: 1, projectPath: "group/demo",
  }), { mode: 0o400 });
  assert.equal((await probe(loadConfig(f.configPath), second.snapshotId)).tools.length, 14);
});

test("receipts hash logs, refuse partial TAP results, detect changed input and do not re-run on verify", async (t) => {
  const { root, dir, config } = folder(t);
  capture(config);
  const plan = path.join(root, "plan.json");
  const evidence = path.join(root, "result");
  const testFile = path.join(root, "pass.test.mjs");
  writeFileSync(testFile, 'import test from "node:test"; test("sample", () => {});\n');
  const checks = [{ id: "unit", kind: "node", command: [process.execPath, "--test", "--test-reporter=tap", testFile] }];
  const save = (pending = []) => writeFileSync(plan, JSON.stringify({ environment: "fixture", reuse: true, checks, pending }), { mode: 0o600 });
  save();
  const receipt = await localReceipt(config, "run", plan, evidence);
  assert.equal(receipt.status, "ready");
  assert.deepEqual(await localReceipt(config, "verify", plan, evidence), receipt);
  writeFileSync(path.join(evidence, "unit.stderr.log"), "changed");
  await assert.rejects(localReceipt(config, "verify", plan, evidence), /日志/);
  save(["manual"]);
  assert.equal((await localReceipt(config, "run", plan, path.join(root, "pending"))).status, "incomplete");
  save();
  writeFileSync(testFile, 'import test from "node:test"; test.skip("sample", () => {});\n');
  assert.equal((await localReceipt(config, "run", plan, path.join(root, "skipped"))).status, "incomplete");
  checks[0].command = [process.execPath, "-e", "require('fs').writeFileSync('public/brief.md','change')"];
  save();
  assert.equal((await localReceipt(config, "run", plan, path.join(root, "drift"))).status, "stale");
  assert.ok(statSync(dir).isDirectory());
  await assert.rejects(localReceipt(config, "verify", plan, evidence));
});

test("private tunnel preparation cannot rebind IDs or start a service implicitly", async (t) => {
  const { root, config } = folder(t);
  capture(config);
  const id = "tunnel_" + "0".repeat(32);
  const { file, started } = await tunnel(config, ["prepare", id]);
  assert.equal(started, false);
  assert.equal(statSync(file).mode & 0o777, 0o400);
  const profile = JSON.parse(readFileSync(file));
  assert.equal(profile.control_plane.api_key, "file:" + path.join(config.stateDirectory, "runtime.key"));
  assert.equal(profile.health.listen_addr, "127.0.0.1:0");
  await assert.rejects(tunnel(config, ["prepare", id.replace("0", "a")]), /differs/);
  symlinkSync(process.execPath, path.join(root, "tunnel-client"));
  const env = { ...process.env, PATH: root + path.delimiter + process.env.PATH };
  const run = spawnSync(process.execPath, [cli, "tunnel", config.profile, "service"], { env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const service = JSON.parse(run.stdout);
  assert.equal(service.installed, false);
  assert.ok(readFileSync(service.file, "utf8").includes(config.profile));
  await assert.rejects(tunnel(config, ["check"]));
  chmodSync(file, 0o600);
  await assert.rejects(tunnel(config, ["check"]), /Invalid snapshot file/);
  unlinkSync(file);
});
