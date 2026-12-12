import { lstatSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { emptyExclusions, MAX_SNAPSHOT_BYTES, reasonForText, writeEntry } from "./capture.mjs";
import { fileStat, MAX_FILE_BYTES, readRegular, unchanged } from "./policy.mjs";

// A folder profile must never bypass a repository's export-ignore rules.
export function requirePlainFolder(root) {
  for (let dir = root; ; dir = path.dirname(dir)) {
    if (lstatSync(path.join(dir, ".git"), { throwIfNoEntry: false })) {
      throw new Error("Use a Git profile for paths inside a checkout.");
    }
    if (path.dirname(dir) === dir) return;
  }
}

function inventory(root, roots, allows) {
  requirePlainFolder(root);
  const files = new Map();
  const excluded = emptyExclusions();
  let count = 0;
  function visit(relative) {
    if (++count > 100000) throw new Error("Folder inventory exceeds 100000 entries. Narrow allowPaths.");
    if (!allows(relative)) { excluded.scope++; return; }
    const target = path.join(root, relative);
    const stat = lstatSync(target);
    if (stat.isSymbolicLink() || realpathSync(target) !== target) { excluded.nonRegular++; return; }
    if (stat.isDirectory()) {
      if (lstatSync(path.join(target, ".git"), { throwIfNoEntry: false })) {
        throw new Error("Nested Git checkout found. Narrow allowPaths or create a separate Git profile.");
      }
      for (const name of readdirSync(target).sort()) visit(relative + "/" + name);
    } else {
      const file = fileStat(root, relative);
      if (file) files.set(relative, file);
      else excluded.nonRegular++;
    }
  }
  for (const name of roots) {
    let parent = root;
    for (const part of name.split("/").slice(0, -1)) {
      parent = path.join(parent, part);
      if (!lstatSync(parent).isDirectory() || realpathSync(parent) !== parent) throw new Error("Invalid parent in allowPaths.");
      if (lstatSync(path.join(parent, ".git"), { throwIfNoEntry: false })) throw new Error("Use a separate Git profile.");
    }
    visit(name);
  }
  return { files, excluded };
}

export function captureFolder(root, stage, roots, allows) {
  const { files, excluded } = inventory(root, roots, allows);
  let size = 0;
  const rows = new Map();
  for (const [name, file] of files) {
    if (file.stat.size > BigInt(MAX_FILE_BYTES)) { excluded.overSize++; continue; }
    const bytes = readRegular(file, MAX_FILE_BYTES);
    const reason = reasonForText(bytes);
    if (reason) { excluded[reason]++; continue; }
    size += bytes.length;
    if (size > MAX_SNAPSHOT_BYTES) throw new Error("Snapshot exceeds its total text size limit.");
    rows.set(name, { path: name, source: writeEntry(stage, "source/" + name, bytes) });
  }
  return { head: null, rows, excluded, verify() {
    const current = inventory(root, roots, allows).files;
    if (current.size !== files.size) throw new Error("Folder contents changed during capture.");
    for (const [name, file] of files) {
      if (!current.has(name) || !unchanged(file.stat, current.get(name).stat)) throw new Error("Source changed during capture.");
    }
  } };
}
