import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SNAPSHOT_ID } from "./policy.mjs";

const reviewFile = "review-snapshot";
const preparedReviewFile = ".review-snapshot-pending";
const reviewLimit = 64 * 1024;

function readPointer(state, name, limit) {
  let descriptor;
  try {
    descriptor = openSync(path.join(state, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    const stat = fstatSync(descriptor, { bigint: true });
    if (!stat.isFile() || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o277n) !== 0n
      || stat.nlink > 1n || stat.size > BigInt(limit)) throw new Error(`Invalid ${name} pointer.`);
    const bytes = readFileSync(descriptor);
    if (bytes.length > limit) throw new Error(`Invalid ${name} pointer.`);
    const text = bytes.toString();
    return { text: text.endsWith("\n") ? text.slice(0, -1) : text, stamp: `${stat.dev}:${stat.ino}:${stat.ctimeNs}` };
  } finally {
    closeSync(descriptor);
  }
}

export function readActive(state) {
  const record = readPointer(state, "active", 65);
  if (!record) return null;
  if (!SNAPSHOT_ID.test(record.text)) throw new Error("Invalid active snapshot ID.");
  return { snapshotId: record.text, stamp: `${record.stamp}:${record.text}` };
}

function readReviewFile(state, name) {
  const record = readPointer(state, name, reviewLimit);
  if (!record) return [];
  const ids = record.text.split("\n");
  if (!ids.every((id) => SNAPSHOT_ID.test(id))) throw new Error(`Invalid ${name} snapshot ID.`);
  return [...new Set(ids)];
}

// Older preparations copied every pin after the selected and previous versions.
// Only the first two IDs belong to the interrupted transition.
function preparedBinding(state) {
  return readReviewFile(state, preparedReviewFile).slice(0, 2);
}

export function readReviewIds(state, activeId) {
  // A rewrite of the permanent list happens before this record is removed.
  const prepared = preparedBinding(state);
  const recorded = readReviewFile(state, reviewFile);
  return new Set(prepared[0] === activeId ? [...recorded, ...prepared] : recorded);
}

export function writeActive(state, snapshotId) {
  replacePointer(state, "active", `${snapshotId}\n`);
}

function replacePointer(state, name, text) {
  const temporary = path.join(state, `.pointer-${randomUUID()}`);
  try {
    writeFileSync(temporary, text, { flag: "wx", mode: 0o400 });
    renameSync(temporary, path.join(state, name));
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function writeReviewFile(state, name, ids) {
  const text = `${ids.join("\n")}\n`;
  if (Buffer.byteLength(text) > reviewLimit) throw new Error("Review snapshot pointer exceeds its size limit.");
  replacePointer(state, name, text);
}

export function prepareReview(state, snapshotId, previousId) {
  const existing = readReviewFile(state, reviewFile);
  const ids = [...new Set([snapshotId, ...(previousId ? [previousId] : []), ...existing])];
  if (ids.length * 65 > reviewLimit) throw new Error("Review snapshot pointer exceeds its size limit.");
  if (snapshotId !== previousId) {
    // The first ID gates the prepared record on the atomic active replacement.
    writeReviewFile(state, preparedReviewFile, previousId ? [snapshotId, previousId] : [snapshotId]);
  } else if (!existing.includes(snapshotId)) {
    writeReviewFile(state, reviewFile, ids);
  }
  return {
    reviewSnapshotId: snapshotId,
    protectedSnapshotId: previousId ?? null,
    reviewSnapshotCount: ids.length,
    reviewBinding: "recorded",
  };
}

// The caller holds the activation lock. Finish any surviving transition before revoking its pins.
export function revokeReview(state, snapshotId) {
  if (!SNAPSHOT_ID.test(snapshotId)) throw new Error("Expected a complete review snapshot ID.");
  const active = readActive(state);
  if (!active) throw new Error("Active snapshot unavailable.");
  if (active.snapshotId === snapshotId) throw new Error("Activate another worktree snapshot before revoking this ID.");
  settleReview(state, active.snapshotId);
  const ids = readReviewFile(state, reviewFile);
  const remaining = ids.filter((id) => id !== snapshotId);
  const changed = remaining.length !== ids.length;
  if (changed) {
    if (remaining.length) writeReviewFile(state, reviewFile, remaining);
    else rmSync(path.join(state, reviewFile));
  }
  const verified = readReviewIds(state, active.snapshotId);
  if (verified.has(snapshotId) || verified.size !== remaining.length || remaining.some((id) => !verified.has(id))) {
    throw new Error("Could not verify the updated review list.");
  }
  return { status: changed ? "revoked" : "not-pinned", snapshotId, activeSnapshotId: active.snapshotId, reviewSnapshotCount: verified.size };
}

export function recordPinnedReview(state, snapshotId, activeId, publish) {
  const existing = readReviewFile(state, reviewFile);
  const ids = [...new Set([...existing, activeId, snapshotId])];
  if (ids.length * 65 > reviewLimit) throw new Error("Review snapshot pointer exceeds its size limit.");
  publish?.();
  if (ids.length !== existing.length) writeReviewFile(state, reviewFile, ids);
  return { reviewSnapshotId: snapshotId, protectedSnapshotId: activeId, reviewSnapshotCount: ids.length, reviewBinding: "recorded" };
}

export function settleReview(state, activeId) {
  const prepared = preparedBinding(state);
  if (!prepared.length) return;
  if (prepared[0] === activeId) {
    const existing = readReviewFile(state, reviewFile);
    const ids = [...new Set([...existing, ...prepared])];
    if (ids.length !== existing.length) writeReviewFile(state, reviewFile, ids);
  }
  // A prepared record that never became active confers no permission.
  rmSync(path.join(state, preparedReviewFile), { force: true });
}
