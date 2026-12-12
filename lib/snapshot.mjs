import { writeFileSync } from "node:fs";
import path from "node:path";
import { createSnapshotManager } from "./lifecycle.mjs";
import { loadSnapshot, readFrozen } from "./policy.mjs";

export function checkProfile(config, create = false) {
  const target = path.join(config.stateDirectory, "profile-id");
  if (create) {
    try {
      writeFileSync(target, config.profileId, { flag: "wx", mode: 0o400 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  try {
    if (readFrozen(config.stateDirectory, "profile-id", 64).toString() !== config.profileId) {
      throw new Error("State directory is already bound to another profile.");
    }
  } catch (error) {
    // Existing v1 snapshots carry scopeId. The first local capture binds their directory.
    if (error.code !== "ENOENT" || create) throw error;
  }
}

export function manager(config) {
  checkProfile(config, false);
  return createSnapshotManager({
    ...config, scanPolicy: "gitleaks-default-v1", loadSnapshot: (root) => loadSnapshot(root, config),
    beforeCapture: () => checkProfile(config, true),
  });
}

export function capture(config, { forReview = false, committed = false } = {}) {
  const result = manager(config).capture(config.repositoryRoot, config.stateDirectory,
    { refresh: true, forReview, committed });
  return { ...result, activated: result.status === "activated" };
}
