import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmdirSync, rmSync, writeFileSync,
} from "node:fs";
import path from "node:path";
import { checkExportIgnore, cleanEnv, git, gitSha, nullRecords, regularGitMode } from "./git-objects.mjs";
import {
  directory, fileStat, layers, loadSnapshot, MAX_FILE_BYTES, MAX_PATCH_BYTES,
  pathWithin, readFrozen, readRegular, SCHEMA_VERSION, sha256, textFile, unchanged,
} from "./policy.mjs";
import { scanDirectory } from "./secrets.mjs";
import { readActive, writeActive } from "./state.mjs";

const maxSnapshotBytes = 160 * 1024 * 1024;
function gitRows(bytes, kind) {
  const rows = new Map();
  for (const row of nullRecords(bytes)) {
    const tab = row.indexOf("\t");
    const fields = row.slice(0, tab).trim().split(/\s+/u);
    const name = row.slice(tab + 1);
    rows.set(name, kind === "index"
      ? { mode: fields[0], oid: fields[1], unmerged: fields[2] !== "0" }
      : { mode: fields[0], oid: fields[2] });
  }
  return rows;
}

function absent(action) {
  try {
    return action();
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

function gitView(repo, allows) {
  const lock = git(repo, ["rev-parse", "--path-format=absolute", "--git-path", "index.lock"]).toString().trim();
  if (absent(() => lstatSync(lock))) throw new Error("The Git index is currently locked. Retry after the writer exits.");
  const head = git(repo, ["rev-parse", "--verify", "HEAD"]).toString().trim();
  const headTree = git(repo, ["ls-tree", "-rz", head]);
  const indexTree = git(repo, ["ls-files", "--stage", "-z"]);
  const unstagedAdditions = git(repo, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const stagedChanges = git(repo, [
    "diff", "--cached", "--name-only", "--no-ext-diff", "--no-textconv", "--no-renames", "-z", head, "--",
  ]);
  const committed = gitRows(headTree, "head");
  const indexed = gitRows(indexTree, "index");
  const untracked = new Set(nullRecords(unstagedAdditions));
  const changedInIndex = new Set(nullRecords(stagedChanges));
  const names = [...new Set([...committed.keys(), ...indexed.keys(), ...untracked])].sort();
  const { excluded: archivedOut, records: attrViews } = checkExportIgnore(repo, names.filter(allows), [[`--source=${head}`], ["--cached"], []]);
  return {
    head, committed, indexed, untracked, changedInIndex, names, archivedOut,
    indexHash: sha256(Buffer.concat([indexTree, stagedChanges])),
    untrackedHash: sha256(unstagedAdditions),
    attributesHash: sha256(Buffer.concat(attrViews)),
  };
}

function verifyCheckout(repo, allows, view, observed) {
  const current = gitView(repo, allows);
  if (current.head !== view.head) throw new Error("HEAD changed during capture. Retry the snapshot.");
  if (current.indexHash !== view.indexHash) throw new Error("The Git index changed during capture. Retry the snapshot.");
  if (current.untrackedHash !== view.untrackedHash) throw new Error("Nonignored untracked paths changed during capture. Retry the snapshot.");
  if (current.attributesHash !== view.attributesHash) throw new Error("Export attributes changed during capture. Retry the snapshot.");
  for (const [file, before] of observed) {
    const found = absent(() => fileStat(repo, file));
    if (before ? !found || !unchanged(before, found.stat) : found !== undefined) {
      throw new Error(`Source changed during capture in ${file}. Retry the snapshot.`);
    }
  }
}

function* unexcludedPaths(view, allows, excluded) {
  for (const file of view.names) {
    if (!allows(file)) excluded.scope++;
    else if ([...view.archivedOut].some((prefix) => pathWithin(file, prefix))) excluded.exportIgnore++;
    else yield file;
  }
}

function writeEntry(stage, relative, bytes) {
  const target = path.join(stage, relative);
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
  return { bytes: bytes.length, sha256: sha256(bytes) };
}

function makePatch(scratch, file, before, after) {
  const oldFile = path.join(scratch, "before");
  const newFile = path.join(scratch, "after");
  writeFileSync(oldFile, before?.bytes ?? "", { mode: 0o600 });
  writeFileSync(newFile, after?.bytes ?? "", { mode: 0o600 });
  const beforeLabel = before ? `a/${file}` : "/dev/null";
  const afterLabel = after ? `b/${file}` : "/dev/null";
  const diff = spawnSync("diff", ["-u", "-L", beforeLabel, "-L", afterLabel, oldFile, newFile],
    { env: cleanEnv, maxBuffer: MAX_PATCH_BYTES, timeout: 15_000 });
  if (diff.status !== 0 && diff.status !== 1) throw new Error("Unified diff failed within its resource limits.");
  let header = `diff --git a/${file} b/${file}\n`;
  if (!before) header += `new file mode ${after.mode}\n`;
  else if (!after) header += `deleted file mode ${before.mode}\n`;
  else if (before.mode !== after.mode) header += `old mode ${before.mode}\nnew mode ${after.mode}\n`;
  const patch = Buffer.concat([Buffer.from(header), diff.stdout]);
  if (patch.length > MAX_PATCH_BYTES) throw new Error("Unified diff exceeds the snapshot size limit.");
  return patch;
}

function blobIdentity(bytes, head) {
  return createHash(head.length === 64 ? "sha256" : "sha1")
    .update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function changed(old, next) {
  return old?.oid !== next?.oid || old?.mode !== next?.mode;
}

function reasonForText(bytes) {
  if (bytes === null || bytes.length > MAX_FILE_BYTES) return "overSize";
  try {
    textFile(bytes);
    return null;
  } catch {
    return "nonText";
  }
}

function capturePath(repo, file, view, stage, scratch, observed) {
  const head = view.committed.get(file);
  // Intent-to-add appears in ls-files but is not a staged addition.
  const index = head || view.changedInIndex.has(file) ? view.indexed.get(file) : undefined;
  const unmerged = view.indexed.get(file)?.unmerged;
  if (unmerged) throw new Error("An approved path has an unresolved Git conflict.");
  if ([head, index].some((entry) => entry && !regularGitMode.test(entry.mode))) return "nonRegular";

  let working;
  if (view.indexed.has(file) || view.untracked.has(file)) {
    const found = absent(() => fileStat(repo, file));
    if (found === null) return "nonRegular";
    observed.set(file, found?.stat);
    if (found) {
      if (found.stat.size > BigInt(MAX_FILE_BYTES)) return "overSize";
      let bytes;
      try {
        bytes = readRegular(found, MAX_FILE_BYTES);
      } catch (error) {
        if (error.code !== "ENOENT" && error.message !== "File changed during read.") throw error;
        throw new Error(`Source changed during capture in ${file}. Retry the snapshot.`, { cause: error });
      }
      const reason = reasonForText(bytes);
      if (reason) return reason;
      working = {
        bytes, oid: blobIdentity(bytes, view.head),
        mode: found.stat.mode & 0o100n ? "100755" : "100644",
      };
    }
  }

  const stagedChanged = changed(head, index);
  const workingChanged = changed(index, working);
  const historic = new Map();
  if (working) historic.set(working.oid, working.bytes);
  for (const entry of [...(stagedChanged ? [head, index] : []), ...(workingChanged ? [index] : [])]) {
    if (!entry || historic.has(entry.oid)) continue;
    const bytes = git(repo, ["cat-file", "blob", entry.oid], { maxBuffer: MAX_FILE_BYTES + 1 });
    const reason = reasonForText(bytes);
    if (reason) return reason;
    historic.set(entry.oid, bytes);
  }

  const result = { path: file };
  if (working) result.source = writeEntry(stage, `source/${file}`, working.bytes);
  const changes = [
    ["staged", head, index, stagedChanged],
    ["working", index, working, workingChanged],
  ];
  for (const [layer, old, next, differs] of changes) {
    if (!differs) continue;
    const before = old && { ...old, bytes: historic.get(old.oid) };
    const after = next && { ...next, bytes: historic.get(next.oid) };
    const status = !after ? "deleted" : before ? "modified" : layer === "staged" ? "added" : "untracked";
    result[layer] = { status, ...writeEntry(stage, `patch/${layer}/${file}`, makePatch(scratch, file, before, after)) };
  }
  return result;
}

function removeFindings(stage, rows, findings) {
  const withheld = new Set();
  for (const finding of findings) {
    const relative = path.relative(stage, path.resolve(stage, finding.File));
    const match = /^(?:source\/|patch\/(?:staged|working)\/)(.+)$/u.exec(relative);
    const file = match?.[1];
    if (!file || !rows.has(file)) throw new Error("Scanner returned a path outside the snapshot manifest.");
    withheld.add(file);
  }
  for (const file of withheld) {
    rmSync(path.join(stage, "source", file), { force: true });
    for (const layer of layers) rmSync(path.join(stage, "patch", layer, file), { force: true });
    rows.delete(file);
  }
  return withheld.size;
}

function seal(root) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) seal(target);
    else if (entry.isFile()) chmodSync(target, 0o400);
    else throw new Error("Unexpected entry in snapshot.");
  }
  chmodSync(root, 0o500);
}

function discardDraft(root) {
  chmodSync(root, 0o700);
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory()) discardDraft(path.join(root, entry.name));
  }
  rmSync(root, { recursive: true });
}

function verifyPayload(snapshot) {
  for (const row of snapshot.manifest.files) {
    if (row.source) readFrozen(snapshot.root, "source/" + row.path, MAX_FILE_BYTES, row.source);
    for (const layer of layers) {
      if (row[layer]) readFrozen(snapshot.root, "patch/" + layer + "/" + row.path, MAX_PATCH_BYTES, row[layer]);
    }
  }
}

function receipt(snapshot, activated) {
  const { head, capturedAt, files, excluded } = snapshot.manifest;
  return {
    snapshotId: snapshot.snapshotId, head, capturedAt, activated,
    sourceFiles: files.filter((row) => row.source).length,
    stagedPaths: files.filter((row) => row.staged).length,
    workingPaths: files.filter((row) => row.working).length,
    excluded,
  };
}

export function capture(config) {
  const { repositoryRoot: repo, stateDirectory: state, allows, scopeId } = config;
  const snapshots = path.join(state, "snapshots");
  mkdirSync(snapshots, { recursive: true, mode: 0o700 });
  directory(snapshots);

  const lock = path.join(state, ".capture-lock");
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("Snapshot preparation already holds the state lock.");
    throw error;
  }

  let stage;
  let scratch;
  try {
    const scanner = spawnSync("gitleaks", ["version"], { env: cleanEnv, encoding: "utf8", timeout: 5000 });
    const scanVersion = scanner.stdout?.trim();
    if (scanner.status !== 0 || !/^\d+\.\d+\.\d+$/u.test(scanVersion ?? "")) {
      throw new Error("Install Gitleaks before preparing a snapshot.");
    }

    const view = gitView(repo, allows);
    if (!gitSha.test(view.head)) throw new Error("The checkout requires a valid HEAD commit.");
    stage = mkdtempSync(path.join(snapshots, ".draft-"));
    scratch = mkdtempSync(path.join(state, ".diff-"));
    const rows = new Map();
    const observed = new Map();
    const excluded = { scope: 0, exportIgnore: 0, nonRegular: 0, nonText: 0, overSize: 0, secretScan: 0 };
    let bytes = 0;
    for (const file of unexcludedPaths(view, allows, excluded)) {
      const row = capturePath(repo, file, view, stage, scratch, observed);
      if (typeof row === "string") {
        excluded[row]++;
        continue;
      }
      if (row.source || row.staged || row.working) {
        rows.set(file, row);
        bytes += (row.source?.bytes ?? 0) + (row.staged?.bytes ?? 0) + (row.working?.bytes ?? 0);
        if (bytes > maxSnapshotBytes) throw new Error("Snapshot exceeds its total text size limit.");
      }
    }
    const scan = scanDirectory(stage);
    if (scan.findings.length) {
      excluded.secretScan = removeFindings(stage, rows, scan.findings);
      if (scanDirectory(stage).findings.length) throw new Error("The filtered snapshot did not pass its final secret scan.");
    }
    verifyCheckout(repo, allows, view, observed);
    if (!rows.size) throw new Error("No shareable files matched the configured paths.");

    const manifest = {
      schema: SCHEMA_VERSION, scopeId, head: view.head, scanVersion,
      capturedAt: new Date().toISOString(), excluded, files: [...rows.values()],
    };
    const priorId = readActive(state);
    if (priorId) {
      const priorRoot = path.join(snapshots, priorId);
      directory(priorRoot, { sealed: true });
      const priorBytes = readFrozen(priorRoot, "manifest.json", 16 * 1024 * 1024);
      if (sha256(priorBytes) !== priorId) throw new Error("Active snapshot does not match its manifest.");
      const prior = JSON.parse(textFile(priorBytes));
      if (prior.scopeId === scopeId && prior.head === view.head && prior.scanVersion === scanVersion
        && JSON.stringify(prior.excluded) === JSON.stringify(excluded)
        && JSON.stringify(prior.files) === JSON.stringify(manifest.files)) {
        const snapshot = loadSnapshot(priorRoot, config);
        verifyPayload(snapshot);
        return receipt(snapshot, false);
      }
    }

    const manifestBytes = Buffer.from(JSON.stringify(manifest));
    if (manifestBytes.length > 16 * 1024 * 1024) throw new Error("Snapshot manifest exceeds its size limit.");
    const snapshotId = sha256(manifestBytes);
    const root = path.join(snapshots, snapshotId);
    writeEntry(stage, "manifest.json", manifestBytes);
    seal(stage);
    renameSync(stage, root);
    stage = undefined;

    const snapshot = loadSnapshot(root, config);
    verifyPayload(snapshot);
    writeActive(state, snapshotId);
    return receipt(snapshot, true);
  } finally {
    try {
      if (stage) discardDraft(stage);
      if (scratch) rmSync(scratch, { recursive: true });
    } finally {
      rmdirSync(lock);
    }
  }
}
