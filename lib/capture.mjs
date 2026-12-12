import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import path from "node:path";
import { checkExportIgnore, cleanEnv, git, gitSha, nullRecords, regularGitMode } from "./git-objects.mjs";
import {
  fileStat, layers, MAX_FILE_BYTES, MAX_PATCH_BYTES,
  patchPath, pathWithin, readFrozen, readRegular, relativePath, sha256, snapshotPath, textFile, unchanged,
} from "./policy.mjs";
import { scanDirectory } from "./secrets.mjs";

export const MAX_SNAPSHOT_BYTES = 160 * 1024 * 1024;

export function gitRows(bytes, kind) {
  const rows = new Map();
  for (const row of nullRecords(bytes)) {
    const tab = row.indexOf("\t");
    const fields = row.slice(0, tab).trim().split(/\s+/u);
    const name = row.slice(tab + 1);
    rows.set(name, kind === "index"
      ? { mode: fields[0], oid: fields[1], unmerged: fields[2] !== "0" }
      : { mode: fields[0], oid: fields[2], ...(kind === "head-sized" ? { size: Number(fields[3]) } : {}) });
  }
  return rows;
}

export function absent(action) {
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
  // HEAD, index and worktree can use the same path as both file and directory.
  const paths = new Set(names);
  const transitions = new Set();
  for (const file of names) {
    for (let at = file.indexOf("/"); at >= 0; at = file.indexOf("/", at + 1)) {
      const prefix = file.slice(0, at);
      if (paths.has(prefix)) {
        transitions.add(prefix);
        transitions.add(file);
      }
    }
  }
  const { excluded: archivedOut, records: attrViews } = checkExportIgnore(repo, names.filter((file) => relativePath(file) && allows(file) === true), [[`--source=${head}`], ["--cached"], []]);
  return {
    head, committed, indexed, untracked, changedInIndex, names, archivedOut, transitions,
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
    const found = absent(() => fileStat(repo, file, { worktree: true }));
    if (before ? !found || !unchanged(before, found.stat) : found !== undefined) {
      throw new Error(`Source changed during capture in ${file}. Retry the snapshot.`);
    }
  }
}

export function* unexcludedPaths(view, allows, excluded) {
  for (const file of view.names) {
    if (!relativePath(file) || allows(file) !== true) excluded.scope++;
    else if ([...view.archivedOut].some((prefix) => pathWithin(file, prefix))) excluded.exportIgnore++;
    else yield file;
  }
}

export function writeEntry(stage, relative, bytes) {
  if (!snapshotPath(relative)) throw new Error("Invalid snapshot entry path.");
  const target = path.join(stage, relative);
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
  return { bytes: bytes.length, sha256: sha256(bytes) };
}

function makePatch(scratch, file, before, after, diffCommand) {
  const oldFile = path.join(scratch, "before");
  const newFile = path.join(scratch, "after");
  writeFileSync(oldFile, before?.bytes ?? "", { mode: 0o600 });
  writeFileSync(newFile, after?.bytes ?? "", { mode: 0o600 });
  const beforeLabel = before ? `a/${file}` : "/dev/null";
  const afterLabel = after ? `b/${file}` : "/dev/null";
  const diff = spawnSync(diffCommand, ["-u", "-L", beforeLabel, "-L", afterLabel, oldFile, newFile],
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

export function blobIdentity(bytes, head) {
  return createHash(head.length === 64 ? "sha256" : "sha1")
    .update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function changed(old, next) {
  return old?.oid !== next?.oid || old?.mode !== next?.mode;
}

export function reasonForText(bytes) {
  if (bytes === null || bytes.length > MAX_FILE_BYTES) return "overSize";
  try {
    textFile(bytes);
    return null;
  } catch {
    return "nonText";
  }
}

function capturePath(repo, file, view, stage, scratch, observed, diffCommand) {
  const head = view.committed.get(file);
  // Intent-to-add appears in ls-files but is not a staged addition.
  const index = head || view.changedInIndex.has(file) ? view.indexed.get(file) : undefined;
  const unmerged = view.indexed.get(file)?.unmerged;
  if (unmerged) throw new Error("An approved path has an unresolved Git conflict.");
  if ([head, index].some((entry) => entry && !regularGitMode.test(entry.mode))) return "nonRegular";

  let working;
  if (view.indexed.has(file) || view.untracked.has(file)) {
    const found = absent(() => fileStat(repo, file, { worktree: true }));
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
    const entry = { status };
    if (!after && view.transitions.has(file)) entry.separateRemoval = true;
    const bytes = makePatch(scratch, file, before, after, diffCommand);
    result[layer] = { ...entry, ...writeEntry(stage, patchPath(layer, file, entry), bytes) };
  }
  return result;
}

export function scannerVersion({ scanner = "gitleaks" } = {}) {
  const result = spawnSync(scanner, ["version"], { env: cleanEnv, encoding: "utf8", timeout: 5000 });
  const version = result.stdout?.trim();
  if (result.status !== 0 || !/^\d+\.\d+\.\d+$/u.test(version ?? "")) {
    throw new Error("Install Gitleaks before preparing a snapshot.");
  }
  return version;
}

export function emptyExclusions() {
  return { scope: 0, exportIgnore: 0, nonRegular: 0, nonText: 0, overSize: 0, secretScan: 0 };
}

// Recheck the exact files, index and sharing attributes after scanning, before publication.
export function captureWorktree(repo, stage, { allows, diffCommand = "diff" }) {
  const view = gitView(repo, allows);
  if (!gitSha.test(view.head)) throw new Error("The checkout requires a valid HEAD commit.");
  const scratch = mkdtempSync(path.join(path.dirname(stage), ".diff-"));
  const observed = new Map();
  const rows = new Map();
  const excluded = emptyExclusions();
  try {
    let bytes = 0;
    for (const file of unexcludedPaths(view, allows, excluded)) {
      const row = capturePath(repo, file, view, stage, scratch, observed, diffCommand);
      if (typeof row === "string") {
        excluded[row]++;
        continue;
      }
      if (row.source || row.staged || row.working) {
        rows.set(file, row);
        bytes += (row.source?.bytes ?? 0) + (row.staged?.bytes ?? 0) + (row.working?.bytes ?? 0);
        if (bytes > MAX_SNAPSHOT_BYTES) throw new Error("Snapshot exceeds its total text size limit.");
      }
    }
    return { head: view.head, rows, excluded, verify: () => verifyCheckout(repo, allows, view, observed) };
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

function removeFindings(stage, rows, findings) {
  const withheld = new Map();
  for (const finding of findings) {
    const relative = path.relative(stage, path.resolve(stage, finding.File));
    const match = /^(?:source\/|(?:patch|removed)\/(?:staged|working)\/)(.+)$/u.exec(relative);
    const file = match?.[1];
    if (!file || !rows.has(file)) throw new Error("Scanner returned a path outside the snapshot manifest.");
    if (!withheld.has(file)) withheld.set(file, new Set());
    withheld.get(file).add(finding.RuleID);
  }
  for (const file of withheld.keys()) {
    const row = rows.get(file);
    if (row.source) rmSync(path.join(stage, "source", file));
    for (const layer of layers) {
      if (row[layer]) rmSync(path.join(stage, patchPath(layer, file, row[layer])));
    }
    rows.delete(file);
  }
  return [...withheld].map(([path, rules]) => ({ path, rules: [...rules].sort() }));
}

export function scanSnapshot(stage, rows, options) {
  const first = scanDirectory(stage, options);
  const withheld = removeFindings(stage, rows, first.findings);
  const final = withheld.length ? scanDirectory(stage, options) : first;
  if (final.findings.length) throw new Error("The filtered snapshot did not pass its final secret scan.");
  return { withheld, exemptCount: final.exemptCount };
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

export function discardDraft(root) {
  chmodSync(root, 0o700);
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory()) discardDraft(path.join(root, entry.name));
  }
  rmSync(root, { recursive: true });
}

export function verifyPayload(root, files) {
  for (const row of files) {
    if (row.source) readFrozen(root, "source/" + row.path, MAX_FILE_BYTES, row.source);
    for (const layer of layers) {
      if (row[layer]) readFrozen(root, patchPath(layer, row.path, row[layer]), MAX_PATCH_BYTES, row[layer]);
    }
  }
}

export function sealSnapshot(stage, manifest) {
  const bytes = Buffer.from(JSON.stringify(manifest));
  if (bytes.length > 16 * 1024 * 1024) throw new Error("Snapshot manifest exceeds its size limit.");
  const manifestEntry = writeEntry(stage, "manifest.json", bytes);
  seal(stage);
  return { snapshotId: manifestEntry.sha256, manifestEntry };
}
