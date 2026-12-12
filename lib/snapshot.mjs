import { mkdirSync, mkdtempSync, renameSync, rmdirSync } from "node:fs";
import path from "node:path";
import { captureWorktree, discardDraft, scannerVersion, scanSnapshot, sealSnapshot, verifyPayload } from "./capture.mjs";
import { directory, loadSnapshot, readFrozen, SCHEMA_VERSION, sha256, textFile } from "./policy.mjs";
import { readActive, writeActive } from "./state.mjs";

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
  try {
    const scanVersion = scannerVersion();
    stage = mkdtempSync(path.join(snapshots, ".draft-"));
    const { head, rows, excluded, verify } = captureWorktree(repo, stage, { allows });
    excluded.secretScan = scanSnapshot(stage, rows).withheld.length;
    verify();
    if (!rows.size) throw new Error("No shareable files matched the configured paths.");

    const manifest = {
      schema: SCHEMA_VERSION, scopeId, head, scanVersion,
      capturedAt: new Date().toISOString(), excluded, files: [...rows.values()],
    };
    const priorId = readActive(state);
    if (priorId) {
      const priorRoot = path.join(snapshots, priorId);
      directory(priorRoot, { sealed: true });
      const priorBytes = readFrozen(priorRoot, "manifest.json", 16 * 1024 * 1024);
      if (sha256(priorBytes) !== priorId) throw new Error("Active snapshot does not match its manifest.");
      const prior = JSON.parse(textFile(priorBytes));
      if (prior.scopeId === scopeId && prior.head === head && prior.scanVersion === scanVersion
        && JSON.stringify(prior.excluded) === JSON.stringify(excluded)
        && JSON.stringify(prior.files) === JSON.stringify(manifest.files)) {
        const snapshot = loadSnapshot(priorRoot, config);
        verifyPayload(snapshot.root, snapshot.manifest.files);
        return receipt(snapshot, false);
      }
    }

    const { snapshotId } = sealSnapshot(stage, manifest);
    const root = path.join(snapshots, snapshotId);
    renameSync(stage, root);
    stage = undefined;

    const snapshot = loadSnapshot(root, config);
    verifyPayload(snapshot.root, snapshot.manifest.files);
    writeActive(state, snapshotId);
    return receipt(snapshot, true);
  } finally {
    try {
      if (stage) discardDraft(stage);
    } finally {
      rmdirSync(lock);
    }
  }
}
