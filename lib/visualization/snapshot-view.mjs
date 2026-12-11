import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const templateFile = new URL("./snapshot-view.html", import.meta.url);
const scriptFile = new URL("./snapshot-view.js", import.meta.url);
const exclusionCodes = ["scope", "exportIgnore", "nonRegular", "nonText", "overSize", "secretScan"];

export function writeSnapshotView(snapshot, filename, { title, review } = {}) {
  const { manifest, snapshotId } = snapshot;
  const view = {
    title,
    snapshotId,
    head: manifest.head,
    capturedAt: manifest.capturedAt,
    kind: manifest.snapshotKind === "committed" ? "committed" : "worktree",
    files: manifest.files.map(({ path, source, staged, working }) => ({
      path,
      ...(source && { source: { bytes: source.bytes, sha256: source.sha256 } }),
      ...(staged && { staged: staged.status }),
      ...(working && { working: working.status }),
    })),
    excluded: Object.fromEntries(exclusionCodes.flatMap((code) => {
      const value = manifest.excluded?.[code];
      return Number.isSafeInteger(value) && value >= 0 ? [[code, value]] : [];
    })),
    ...(review && { review }),
  };
  const template = readFileSync(templateFile, "utf8");
  const script = readFileSync(scriptFile, "utf8");
  if (/<\/script/iu.test(script)) throw new Error("Snapshot viewer script cannot be embedded safely.");
  const scriptHash = createHash("sha256").update(script).digest("base64");
  const data = JSON.stringify(view).replace(/[<>&\u2028\u2029]/gu, (character) => {
    return "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0");
  });
  const html = template.replace("SNAPSHOT_SCRIPT_HASH", () => scriptHash)
    .replace("SNAPSHOT_APP_SOURCE", () => script)
    .replace("SNAPSHOT_DATA_PAYLOAD", () => data);
  writeFileSync(filename, html, { flag: "wx", mode: 0o600 });
}
