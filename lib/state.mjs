import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readFrozen, SNAPSHOT_ID, textFile } from "./policy.mjs";

const pointer = "active";

export function readActive(state) {
  let value;
  try {
    value = textFile(readFrozen(state, pointer, 65));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
  const id = value.replace(/\n$/u, "");
  if (!SNAPSHOT_ID.test(id)) throw new Error("Invalid active snapshot pointer.");
  return id;
}

export function writeActive(state, snapshotId) {
  const temporary = path.join(state, ".active-" + randomUUID());
  try {
    writeFileSync(temporary, snapshotId + "\n", { flag: "wx", mode: 0o400 });
    renameSync(temporary, path.join(state, pointer));
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
