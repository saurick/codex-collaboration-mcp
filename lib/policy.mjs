import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync,
} from "node:fs";
import path from "node:path";

const privateParts = new Set([
  "credentials", "node_modules", "secrets", "private",
  "raw-source-files", "certificates",
]);

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_PATCH_BYTES = 20 * 1024 * 1024;
export const SNAPSHOT_ID = /^[a-f0-9]{64}$/u;
export const SCHEMA_VERSION = 1;
export const layers = ["staged", "working"];
export const statuses = new Set(["added", "modified", "deleted", "untracked"]);

export function relativePath(value) {
  return typeof value === "string" && value.length > 0 && Buffer.byteLength(value) <= 400
    && !/[\\\u0000-\u001f\u007f]/u.test(value)
    && value.split("/").every((part) => part && part !== "." && part !== "..");
}

// Internal prefixes are not part of the repository's 400-byte path budget.
export function snapshotPath(value) {
  return typeof value === "string" && relativePath(value.replace(/^(?:source|(?:patch|removed)\/(?:staged|working))\//u, ""));
}

// Only a deleted path that collides with a directory needs a separate tree.
export function patchPath(layer, file, entry) {
  return (entry.separateRemoval ? "removed/" : "patch/") + layer + "/" + file;
}

export function pathWithin(file, prefix) {
  return file === prefix || file.startsWith(`${prefix}/`);
}

export function shareablePath(file) {
  if (!relativePath(file)) return false;
  const parts = file.toLowerCase().split("/");
  return parts.every((part) => !part.startsWith(".") && !part.endsWith(".state") && !privateParts.has(part))
    && !/^(?:id_[a-z0-9_]+|credentials?|secrets?|passwords?)(?:\.|$)/u.test(parts.at(-1))
    && !/\.(?:key|pem|p12|pfx|kdbx|token)$/u.test(parts.at(-1));
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function textFile(bytes) {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/u.test(text)) throw new Error("Non-text file.");
  return text;
}

export function directory(root, { sealed = false } = {}) {
  const stat = lstatSync(root);
  if (!stat.isDirectory() || realpathSync(root) !== root || stat.uid !== process.getuid()
    || (stat.mode & (sealed ? 0o277 : 0o077)) !== 0) {
    throw new Error("Expected a private directory owned by the current account.");
  }
}

export function fileStat(root, relative, { sealed = false, worktree = false } = {}) {
  if (!(sealed ? snapshotPath(relative) : relativePath(relative))) throw new Error("Invalid relative path.");
  const parts = relative.split("/");
  let target = root;
  for (const part of parts.slice(0, -1)) {
    target = path.join(target, part);
    const parent = lstatSync(target);
    // A regular file can replace a tracked directory. Never follow a link.
    if (worktree && parent.isFile() && parent.nlink === 1) return undefined;
    if (!parent.isDirectory() || (sealed && (parent.uid !== process.getuid() || (parent.mode & 0o277) !== 0))) {
      return null;
    }
  }
  target = path.join(target, parts.at(-1));
  const stat = lstatSync(target, { bigint: true });
  if (worktree && stat.isDirectory()) return undefined;
  return stat.isFile() && stat.nlink === 1n && realpathSync(target) === target ? { target, stat } : null;
}

export function unchanged(before, after) {
  return before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.mode === after.mode && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}

export function readRegular(file, maxBytes) {
  if (!file || file.stat.size > BigInt(maxBytes)) throw new Error("File is outside the read limits.");
  const descriptor = openSync(file.target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!unchanged(file.stat, fstatSync(descriptor, { bigint: true }))) throw new Error("File changed during read.");
    const bytes = readFileSync(descriptor);
    if (!unchanged(file.stat, fstatSync(descriptor, { bigint: true }))) throw new Error("File changed during read.");
    return bytes;
  } finally {
    closeSync(descriptor);
  }
}

export function readFrozen(root, relative, maxBytes, expected) {
  const file = frozenFileStat(root, relative, expected?.bytes);
  const bytes = readRegular(file, maxBytes);
  if (expected && sha256(bytes) !== expected.sha256) {
    throw new Error("Snapshot file did not match its manifest.");
  }
  return bytes;
}

export function frozenFileStat(root, relative, expectedBytes) {
  const file = fileStat(root, relative, { sealed: true });
  if (!file || (file.stat.mode & 0o277n) !== 0n || file.stat.uid !== BigInt(process.getuid())) {
    throw new Error("Invalid snapshot file.");
  }
  if (expectedBytes !== undefined && file.stat.size !== BigInt(expectedBytes)) {
    throw new Error("Snapshot file did not match its manifest.");
  }
  return file;
}

function validEntry(entry, cap) {
  return entry && Number.isSafeInteger(entry.bytes) && entry.bytes >= 0
    && entry.bytes <= cap && SNAPSHOT_ID.test(entry.sha256);
}

export function loadSnapshot(root, config) {
  directory(root, { sealed: true });
  const bytes = readFrozen(root, "manifest.json", 16 * 1024 * 1024);
  const snapshotId = sha256(bytes);
  if (path.basename(root) !== snapshotId) throw new Error("Snapshot ID does not match the manifest.");
  const manifest = JSON.parse(textFile(bytes));
  const folder = config.mode === "folder";
  if (manifest.schema !== SCHEMA_VERSION || manifest.scopeId !== config.scopeId
    || (folder ? manifest.snapshotKind !== "folder" || manifest.head !== null
      : ![undefined, "worktree", "committed"].includes(manifest.snapshotKind) || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(manifest.head))
    || !manifest.scanVersion || !Array.isArray(manifest.files)) throw new Error("Invalid snapshot manifest.");
  const byPath = new Map();
  for (const row of manifest.files) {
    if ((folder || manifest.snapshotKind === "committed") && (row.staged || row.working)) throw new Error("Invalid source-only snapshot.");
    if (!relativePath(row.path) || config.allows(row.path) !== true || byPath.has(row.path) || !(row.source || row.staged || row.working)
      || (row.source && !validEntry(row.source, MAX_FILE_BYTES))) throw new Error("Invalid snapshot path.");
    for (const layer of layers) {
      if (row[layer] && (!validEntry(row[layer], MAX_PATCH_BYTES) || !statuses.has(row[layer].status)
        || (row[layer].separateRemoval !== undefined && (row[layer].separateRemoval !== true || row[layer].status !== "deleted")))) {
        throw new Error("Invalid patch manifest.");
      }
    }
    byPath.set(row.path, row);
  }
  return { root, snapshotId, manifest, byPath, allows: config.allows };
}
