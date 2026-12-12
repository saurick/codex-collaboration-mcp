import { spawnSync } from "node:child_process";
import { relativePath } from "./policy.mjs";

export const cleanEnv = { PATH: process.env.PATH, LC_ALL: "C" };
export const gitSha = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;
export const regularGitMode = /^100(?:644|755)$/u;

export function gitResult(repo, args, { input, maxBuffer = 32 * 1024 * 1024, timeout = 20_000 } = {}) {
  return spawnSync("git", [
    "-c", "diff.autoRefreshIndex=false", "-c", "core.fsmonitor=false",
    "--no-replace-objects", "--literal-pathspecs", ...args,
  ], {
    cwd: repo, input, maxBuffer, timeout,
    env: { ...cleanEnv, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_GRAFT_FILE: "/dev/null" },
  });
}

export function git(repo, args, options) {
  const result = gitResult(repo, args, options);
  if (result.error?.code === "ENOBUFS" && args[0] === "cat-file") return null;
  if (result.status !== 0) throw new Error(`Git ${args[0]} failed. Verify the repository and Git version.`);
  return result.stdout;
}

export function nullRecords(bytes) {
  if (!bytes.length) return [];
  const records = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split("\0");
  if (records.pop() !== "") throw new Error("Invalid Git record stream.");
  return records;
}

export function checkExportIgnore(repo, names, views) {
  const candidates = new Set();
  for (const name of names) {
    if (!relativePath(name)) throw new Error("Invalid attribute path.");
    const parts = name.split("/");
    for (let count = 1; count <= parts.length; count++) candidates.add(parts.slice(0, count).join("/"));
  }
  // A conflicted rule file cannot authorize a capture. Historical trees use only --source.
  if (views.some((flags) => flags.includes("--cached"))) {
    for (const record of nullRecords(git(repo, ["ls-files", "--unmerged", "-z"]))) {
      const file = record.slice(record.indexOf("\t") + 1);
      if (file === ".gitattributes" || (file.endsWith("/.gitattributes")
        && candidates.has(file.slice(0, -"/.gitattributes".length)))) {
        throw new Error("A Gitattributes sharing rule has an unresolved Git conflict.");
      }
    }
  }
  const input = Buffer.from([...candidates].map((name) => `${name}\0`).join(""));
  const records = views.map((flags) => git(repo, ["check-attr", ...flags, "-z", "--stdin", "export-ignore"], { input }));
  const excluded = new Set();
  for (const view of records) {
    const attrs = nullRecords(view);
    if (attrs.length % 3 !== 0) throw new Error("Invalid Git attribute records.");
    for (let index = 0; index < attrs.length; index += 3) {
      if (attrs[index + 2] !== "unspecified" && attrs[index + 2] !== "unset") excluded.add(attrs[index]);
    }
  }
  return { excluded, records };
}

function* blobBatch(repo, entries, byteCount) {
  const input = entries.map((entry) => `${entry.oid}\n`).join("");
  const response = git(repo, ["cat-file", "--batch"], { input, maxBuffer: byteCount + entries.length * 128 });
  if (!response) throw new Error("Committed Git objects exceed the batch limit.");
  let offset = 0;
  for (const entry of entries) {
    const headerEnd = response.indexOf(10, offset);
    const dataEnd = headerEnd + 1 + entry.size;
    if (headerEnd < 0 || response.toString("ascii", offset, headerEnd) !== `${entry.oid} blob ${entry.size}`
      || response[dataEnd] !== 10) throw new Error("Committed Git blob is unavailable or has inconsistent metadata.");
    yield { ...entry, bytes: response.subarray(headerEnd + 1, dataEnd) };
    offset = dataEnd + 1;
  }
  if (offset !== response.length) throw new Error("Unexpected data in committed Git blob batch.");
}

export function* readGitBlobs(repo, entries) {
  let batch = [];
  let byteCount = 0;
  for (const entry of entries) {
    if (batch.length === 512 || byteCount + entry.size > 16 * 1024 * 1024) {
      yield* blobBatch(repo, batch, byteCount);
      batch = [];
      byteCount = 0;
    }
    batch.push(entry);
    byteCount += entry.size;
  }
  if (batch.length) yield* blobBatch(repo, batch, byteCount);
}
