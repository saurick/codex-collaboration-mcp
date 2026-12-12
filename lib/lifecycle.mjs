import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, mkdirSync, mkdtempSync, openSync, renameSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  absent, blobIdentity, captureWorktree, discardDraft, emptyExclusions, gitRows, MAX_SNAPSHOT_BYTES,
  reasonForText, scannerVersion, scanSnapshot, sealSnapshot, unexcludedPaths, verifyPayload, writeEntry,
} from "./capture.mjs";
import { checkExportIgnore, git, gitSha, regularGitMode, readGitBlobs } from "./git-objects.mjs";
import { directory, MAX_FILE_BYTES, pathWithin, readFrozen, SCHEMA_VERSION, sha256 } from "./policy.mjs";
import { captureFolder } from "./folder.mjs";
import { prepareReview, readActive, readReviewIds, recordPinnedReview, revokeReview, settleReview, writeActive } from "./state.mjs";

function withActivationLock(state, action) {
  const lock = path.join(state, ".activation.lock");
  const descriptor = openSync(lock, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0) {
      throw new Error("Invalid snapshot activation lock.");
    }
    // The inherited file description stays locked until our descriptor closes.
    const mac = process.platform === "darwin";
    const locked = spawnSync(mac ? "/usr/bin/lockf" : "/usr/bin/flock",
      mac ? ["-s", "-t", "0", "3"] : ["-n", "-E", "75", "3"], {
      stdio: ["ignore", "ignore", "ignore", descriptor], timeout: 5_000,
    });
    if (locked.status === 75) return { status: "conflict", reason: "ACTIVATION_LOCK_BUSY" };
    if (locked.status !== 0) throw new Error("Could not acquire the native snapshot activation lock.");
    return action();
  } finally {
    closeSync(descriptor);
  }
}

export function createSnapshotManager({
  allows, loadSnapshot, scopeId, scanPolicy, isExempt, scanner, diffCommand, folderRoots,
  exemptField = "exemptCount", requireSource = false, beforeCapture,
}) {
  if (typeof allows !== "function" || typeof loadSnapshot !== "function" || !scanPolicy) {
    throw new Error("Snapshot manager requires scope, loader and scan policy.");
  }

  function committedShareScope(repo, head, names) {
    const allowedNames = names.filter((file) => allows(file) === true);
    const { excluded: archivedOut, records } = checkExportIgnore(repo, allowedNames, [[`--source=${head}`], ["--cached"], []]);
    return { archivedOut, attributesHash: sha256(Buffer.concat(records)) };
  }

  function committedView(repo) {
    const head = git(repo, ["rev-parse", "--verify", "HEAD"]).toString().trim();
    const committed = gitRows(git(repo, ["ls-tree", "-rlz", head]), "head-sized");
    const names = [...committed.keys()].sort();
    return { head, committed, names, ...committedShareScope(repo, head, names) };
  }

  function verifyCommitted(repo, view) {
    if (git(repo, ["rev-parse", "--verify", "HEAD"]).toString().trim() !== view.head) {
      throw new Error("HEAD changed during committed capture. Retry the snapshot.");
    }
    if (committedShareScope(repo, view.head, view.names).attributesHash !== view.attributesHash) {
      throw new Error("Export attributes changed during committed capture. Retry the snapshot.");
    }
  }

  function* admittedBlobs(view, excluded) {
    for (const file of unexcludedPaths(view, allows, excluded)) {
      const entry = view.committed.get(file);
      if (!regularGitMode.test(entry.mode)) {
        excluded.nonRegular++;
        continue;
      }
      if (!gitSha.test(entry.oid) || !Number.isSafeInteger(entry.size) || entry.size < 0) {
        throw new Error("Invalid committed file metadata.");
      }
      if (entry.size > MAX_FILE_BYTES) excluded.overSize++;
      else yield { file, ...entry };
    }
  }

  function captureCommitted(repo, stage, view) {
    const rows = new Map();
    const excluded = emptyExclusions();
    let bytes = 0;
    for (const blob of readGitBlobs(repo, admittedBlobs(view, excluded))) {
      if (blobIdentity(blob.bytes, view.head) !== blob.oid) throw new Error("Committed Git blob failed identity verification.");
      const reason = reasonForText(blob.bytes);
      if (reason) {
        excluded[reason]++;
        continue;
      }
      bytes += blob.size;
      if (bytes > MAX_SNAPSHOT_BYTES) throw new Error("Snapshot exceeds its total text size limit.");
      rows.set(blob.file, { path: blob.file, source: writeEntry(stage, `source/${blob.file}`, blob.bytes) });
    }
    return { head: view.head, rows, excluded, verify: () => verifyCommitted(repo, view) };
  }

  function sameMaterial(left, right) {
    return left.schema === right.schema && left.head === right.head && left.scanVersion === right.scanVersion
      && left.scopeId === right.scopeId && left.scanPolicy === right.scanPolicy && left.snapshotKind === right.snapshotKind
      && JSON.stringify(left.files) === JSON.stringify(right.files);
  }

  function capture(repo, state, { refresh = false, forReview = false, committed = false } = {}) {
    if (committed && (folderRoots || !refresh || !forReview)) throw new Error("Committed reviews require a Git review refresh.");
    if (!folderRoots && git(repo, ["rev-parse", "--show-toplevel"]).toString().trim() !== repo) {
      throw new Error("Select the Git checkout root.");
    }
    if (pathWithin(state, repo)) throw new Error("Use a private state directory outside the checkout.");
    mkdirSync(state, { recursive: true, mode: 0o700 });
    directory(state);
    const snapshots = path.join(state, "snapshots");
    mkdirSync(snapshots, { recursive: true, mode: 0o700 });
    directory(snapshots);
    beforeCapture?.();
    const expected = refresh && !committed ? readActive(state) : undefined;
    const previous = expected ? previousSnapshot(snapshots, expected.snapshotId) : undefined;
    const scanVersion = scannerVersion({ scanner });
    const view = committed ? committedView(repo) : undefined;
    const stage = mkdtempSync(path.join(snapshots, ".draft-"));
    let published = false;
    try {
      const worktree = committed ? undefined : folderRoots
        ? captureFolder(repo, stage, folderRoots, allows)
        : captureWorktree(repo, stage, { allows, diffCommand });
      const identity = {
        schema: SCHEMA_VERSION, head: (view ?? worktree).head, scanVersion, scanPolicy,
        ...(scopeId && { scopeId }),
        ...(folderRoots && { snapshotKind: "folder" }),
        ...(committed ? { snapshotKind: "committed", exportScope: view.attributesHash } : {}),
      };
      if (committed) {
        const reused = findCommittedReview(state, snapshots, identity);
        if (reused) {
          verifyPayload(reused.root, reused.manifest.files);
          const pin = pinCommitted(repo, state, snapshots, view, reused.snapshotId);
          if (pin.status === "conflict") return pin;
          return {
            ...pin, snapshotPath: reused.root, head: view.head, snapshotKind: "committed",
            sourceFiles: reused.manifest.files.length, capturedAt: reused.manifest.capturedAt,
            checkedAt: new Date().toISOString(), scanReused: true, excluded: reused.manifest.excluded,
          };
        }
      }
      const { head, rows, excluded, verify } = worktree ?? captureCommitted(repo, stage, view);
      verify();
      const capturedAt = new Date().toISOString();

      const prior = previous?.manifest;
      const scanReused = prior?.scanPolicy === scanPolicy && prior.excluded?.secretScan === 0
        && sameMaterial({ ...identity, files: [...rows.values()] }, prior);
      let withheld = [];
      let exemptCount;
      if (scanReused) {
        exemptCount = prior[exemptField];
      } else {
        const scan = scanSnapshot(stage, rows, { scanner, isExempt });
        withheld = scan.withheld;
        excluded.secretScan = withheld.length;
        exemptCount = scan.exemptCount;
      }
      const files = [...rows.values()];
      if (!files.length || (requireSource && !files.some((row) => row.source))) throw new Error("The candidate has no approved source files.");
      const report = {
        head, capturedAt,
        snapshotKind: identity.snapshotKind ?? "worktree",
        sourceFiles: files.filter((row) => row.source).length,
        changedPaths: files.filter((row) => row.staged || row.working).length,
        stagedPaths: files.filter((row) => row.staged).length,
        workingPaths: files.filter((row) => row.working).length,
        untrackedPaths: files.filter((row) => row.working?.status === "untracked").length,
        deletedPaths: files.filter((row) => row.staged?.status === "deleted" || row.working?.status === "deleted").length,
        scanVersion, scanPolicy, [exemptField]: exemptCount, excluded, withheld,
      };
      const manifest = { ...identity, capturedAt, [exemptField]: exemptCount, excluded, files };
      // Scanning may be reused independently of the exclusion counts exposed by this manifest.
      if (prior && sameMaterial(manifest, prior) && isDeepStrictEqual(prior.excluded, excluded)
        && prior[exemptField] === exemptCount) {
        verifyPayload(previous.root, prior.files);
        verify();
        const active = switchActive(state, previous.snapshotId, { expected, forReview });
        if (active.status === "conflict") return active;
        return {
          ...report, ...active, snapshotPath: previous.root, capturedAt: prior.capturedAt,
          checkedAt: new Date().toISOString(), scanReused,
        };
      }

      const { snapshotId, manifestEntry } = sealSnapshot(stage, manifest);
      const result = path.join(snapshots, snapshotId);
      const publish = () => {
        renameSync(stage, result);
        published = true;
      };
      readFrozen(stage, "manifest.json", 16 * 1024 * 1024, manifestEntry);
      verifyPayload(stage, files);
      if (!refresh) {
        verify();
        publish();
        return { ...report, snapshotId, snapshotPath: result };
      }
      if (committed) {
        const pin = pinCommitted(repo, state, snapshots, view, snapshotId, publish);
        if (pin.status === "conflict") return pin;
        return { ...report, ...pin, snapshotPath: result, checkedAt: new Date().toISOString(), scanReused };
      }
      verify();
      const active = switchActive(state, snapshotId, { expected, publish, forReview });
      if (active.status === "conflict") return active;
      return { ...report, ...active, snapshotPath: result, checkedAt: new Date().toISOString(), scanReused };
    } finally {
      if (!published) discardDraft(stage);
    }
  }

  // A configuration may narrow its allow-list. Never reuse files or approvals from an old scope.
  function previousSnapshot(snapshots, id) {
    const root = path.join(snapshots, id);
    if (scopeId) {
      directory(root, { sealed: true });
      const bytes = readFrozen(root, "manifest.json", 16 * 1024 * 1024);
      if (sha256(bytes) !== id) throw new Error("Invalid previous manifest.");
      if (JSON.parse(bytes).scopeId !== scopeId) return undefined;
    }
    return loadSnapshot(root);
  }

  function findCommittedReview(state, snapshots, identity) {
    const active = readActive(state);
    if (!active) throw new Error("Activate a worktree snapshot before pinning a committed review.");
    const ids = [...readReviewIds(state, active.snapshotId)].reverse();
    for (const id of ids) {
      const snapshot = absent(() => previousSnapshot(snapshots, id));
      const prior = snapshot?.manifest;
      if (prior?.snapshotKind === "committed" && prior.head === identity.head && prior.exportScope === identity.exportScope
        && prior.scanVersion === identity.scanVersion && prior.scanPolicy === identity.scanPolicy) return snapshot;
    }
    return undefined;
  }

  function pinCommitted(repo, state, snapshots, view, snapshotId, publish) {
    return withActivationLock(state, () => {
      verifyCommitted(repo, view);
      const active = readActive(state);
      if (!active) throw new Error("Activate a worktree snapshot before pinning a committed review.");
      const current = loadSnapshot(path.join(snapshots, active.snapshotId));
      if (current.manifest.snapshotKind === "committed") throw new Error("The active snapshot must cover the worktree.");
      if (!publish && !readReviewIds(state, active.snapshotId).has(snapshotId)) {
        return { status: "conflict", reason: "REVIEW_SNAPSHOT_APPROVAL_CHANGED", activeSnapshotId: active.snapshotId };
      }
      settleReview(state, active.snapshotId);
      const receipt = recordPinnedReview(state, snapshotId, active.snapshotId, publish);
      return { status: "pinned", snapshotId, activeSnapshotId: active.snapshotId, ...receipt };
    });
  }

  function switchActive(state, snapshotId, { expected, publish, forReview = false } = {}) {
    return withActivationLock(state, () => {
      const current = readActive(state);
      if (expected !== undefined && current?.stamp !== expected?.stamp) {
        return {
          status: "conflict", reason: "ACTIVE_SNAPSHOT_CHANGED",
          expectedSnapshotId: expected?.snapshotId ?? null, activeSnapshotId: current?.snapshotId ?? null,
        };
      }
      const activePointer = path.join(state, "active");
      settleReview(state, current?.snapshotId);
      const previousId = current && (!forReview || previousSnapshot(path.join(state, "snapshots"), current.snapshotId))
        ? current.snapshotId : undefined;
      const review = forReview ? prepareReview(state, snapshotId, previousId) : undefined;
      if (previousId === snapshotId) return { status: "unchanged", snapshotId, activePointer, ...review };
      publish?.();
      writeActive(state, snapshotId);
      if (review) {
        try {
          settleReview(state, snapshotId);
        } catch {
          // The active replacement already committed the durable review binding.
          review.reviewBinding = "pending";
        }
      }
      return { status: "activated", snapshotId, activePointer, ...review };
    });
  }

  function revoke(state, id) {
    directory(state);
    return withActivationLock(state, () => revokeReview(state, id));
  }

  function activate(snapshotRoot) {
    const snapshots = path.dirname(snapshotRoot);
    const state = path.dirname(snapshots);
    if (path.basename(snapshots) !== "snapshots") throw new Error("Select a snapshot inside the state directory.");
    directory(state);
    directory(snapshots);
    const snapshot = loadSnapshot(snapshotRoot);
    if (snapshot.manifest.snapshotKind === "committed") throw new Error("Select the committed review snapshot by its ID.");
    verifyPayload(snapshotRoot, snapshot.manifest.files);
    return switchActive(state, snapshot.snapshotId);
  }
  return { capture, activate, revoke };
}

export function activeSelector(state, loadSnapshot) {
  directory(state);
  const snapshots = path.join(state, "snapshots");
  const load = (snapshotId) => {
    directory(snapshots);
    return loadSnapshot(path.join(snapshots, snapshotId));
  };
  let current;
  let review;
  return (requestedId) => {
    const activeId = readActive(state)?.snapshotId;
    if (!activeId) throw new Error("Active snapshot unavailable.");
    if (requestedId && requestedId !== activeId && readReviewIds(state, activeId).has(requestedId)) {
      if (review?.snapshotId !== requestedId) review = load(requestedId);
      return review;
    }
    if (current?.snapshotId !== activeId) current = load(activeId);
    return current;
  };
}
