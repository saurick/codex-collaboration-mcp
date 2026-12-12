import { realpathSync, mkdirSync, writeFileSync, rmdirSync, lstatSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { requirePlainFolder } from "./folder.mjs";
import { git } from "./git-objects.mjs";
import { directory, fileStat, pathWithin, readRegular, sha256, shareablePath, textFile } from "./policy.mjs";

const absolutePath = z.string().refine(path.isAbsolute);
const schema = z.object({
  mode: z.enum(["git", "folder"]).default("git"),
  gitlab: z.boolean().default(false),
  repositoryRoot: absolutePath,
  stateDirectory: absolutePath,
  allowPaths: z.array(z.string().refine(shareablePath)).min(1).max(100),
}).strict();

function validateSource(repositoryRoot, mode, gitlab) {
  if (!lstatSync(repositoryRoot).isDirectory() || repositoryRoot === path.parse(repositoryRoot).root) throw new Error("Choose a dedicated directory.");
  if (mode === "folder") {
    if (gitlab) throw new Error("GitLab requires a Git profile.");
    requirePlainFolder(repositoryRoot);
  } else if (git(repositoryRoot, ["rev-parse", "--show-toplevel"]).toString().trimEnd() !== repositoryRoot
    || git(repositoryRoot, ["rev-parse", "--is-shallow-repository"]).toString().trim() !== "false" ||
    !git(repositoryRoot, ["rev-parse", "--verify", "HEAD"]).length) {
    throw new Error("Select the root of a full, non-bare Git checkout.");
  }
}

export function loadConfig(filename) {
  const parent = realpathSync(path.dirname(path.resolve(filename)));
  const name = path.basename(filename);
  const configFile = fileStat(parent, name);
  if (!configFile || configFile.stat.uid !== BigInt(process.getuid()) || (configFile.stat.mode & 0o077n) !== 0n) {
    throw new Error("Use a regular config file owned by your account with mode 0600 or 0400.");
  }
  const bytes = readRegular(configFile, 32 * 1024);
  let values;
  try {
    values = JSON.parse(textFile(bytes));
  } catch {
    throw new Error("Config must be valid UTF-8 JSON.");
  }
  const parsed = schema.safeParse(values);
  if (!parsed.success) throw new Error("Config requires absolute repositoryRoot and stateDirectory plus a nonempty allowPaths list of relative paths.");

  const repositoryRoot = realpathSync(parsed.data.repositoryRoot);
  const stateDirectory = realpathSync(parsed.data.stateDirectory);
  if (pathWithin(stateDirectory, repositoryRoot) || pathWithin(repositoryRoot, stateDirectory)
    || pathWithin(path.join(parent, name), repositoryRoot)) {
    throw new Error("Keep the private config and state outside the selected checkout.");
  }
  directory(stateDirectory);
  const { mode, gitlab } = parsed.data;
  validateSource(repositoryRoot, mode, gitlab);
  const allowPaths = [...new Set(parsed.data.allowPaths)].sort();
  const profile = path.join(parent, name);
  return {
    repositoryRoot, stateDirectory, mode, gitlab, profile, allowPaths,
    profileId: sha256(JSON.stringify({ profile, repositoryRoot, mode })),
    ...(mode === "folder" && { folderRoots: allowPaths.filter((file) => !allowPaths.some((dir) => dir !== file && pathWithin(file, dir))) }),
    scopeId: sha256(JSON.stringify({ repositoryRoot, allowPaths, ...(mode === "folder" && { mode }) })),
    allows: (file) => shareablePath(file) && allowPaths.some((allowed) => pathWithin(file, allowed)),
  };
}

export function initialize(filename, mode, source, allowPaths) {
  const parent = realpathSync(path.dirname(path.resolve(filename)));
  const target = path.join(parent, path.basename(filename));
  const repositoryRoot = realpathSync(source);
  const stateDirectory = target + ".state";
  const values = schema.parse({ repositoryRoot, stateDirectory, mode, allowPaths });
  if (pathWithin(target, repositoryRoot) || pathWithin(repositoryRoot, stateDirectory)) {
    throw new Error("Choose an external configuration file.");
  }
  validateSource(repositoryRoot, mode, values.gitlab);
  mkdirSync(stateDirectory, { mode: 0o700 });
  try {
    writeFileSync(target, JSON.stringify(values, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  } catch (error) {
    rmdirSync(stateDirectory);
    throw error;
  }
  return { profile: target, mode, allowPaths };
}
