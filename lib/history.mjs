import { pagination } from "./pagination.mjs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkExportIgnore, git, gitResult, gitSha, nullRecords, regularGitMode } from "./git-objects.mjs";
import { MAX_FILE_BYTES, MAX_PATCH_BYTES, pathWithin, sha256, textFile } from "./policy.mjs";
import { scanDirectory } from "./secrets.mjs";

const historyWindow = 24;
const changeWindow = 16;
const callBudgetMs = 10_000;
const unavailable = { error: "COMMIT_UNAVAILABLE" };
const invalidCursor = { error: "HISTORY_CURSOR_INVALID" };
const commitSource = "git_commit";
const changeStatus = new Map([["A", "added"], ["M", "modified"], ["D", "deleted"]]);

function commits(repo, ref, options) {
  const lines = git(repo, ["rev-list", "--timestamp", "--parents", ...options, ref, "--"]).toString().trim();
  if (!lines) return [];
  return lines.split("\n").map((line) => {
    const [timestamp, sha, ...parents] = line.split(" ");
    if (!/^\d+$/u.test(timestamp) || !gitSha.test(sha) || parents.some((parent) => !gitSha.test(parent))) {
      throw new Error("Invalid commit metadata.");
    }
    return { sha, committedAt: new Date(Number(timestamp) * 1000).toISOString(), parents };
  });
}

function selectedCommit(repo, snapshot, sha) {
  const { head } = snapshot.manifest;
  if (sha.length !== head.length) return null;
  const type = gitResult(repo, ["cat-file", "-t", sha], { maxBuffer: 4096 });
  if (type.status !== 0 || type.stdout.toString().trim() !== "commit") return null;
  const ancestry = gitResult(repo, ["merge-base", "--is-ancestor", sha, head], { maxBuffer: 4096, timeout: 8000 });
  if (ancestry.status !== 0) return null;
  return commits(repo, sha, ["--max-count=1"])[0];
}

function diffTarget(commit) {
  return commit.parents.length ? [commit.parents[0], commit.sha] : ["--root", commit.sha];
}

function comparison(commit) {
  return commit.parents.length ? "first-parent" : "empty-tree";
}

function allowed(snapshot, file) {
  return snapshot.byPath.has(file) && snapshot.allows(file) === true;
}

function archived(repo, snapshot, commit, paths) {
  if (!paths.length) return new Set();
  const revisions = new Set([snapshot.manifest.head, commit.sha, ...commit.parents.slice(0, 1)]);
  return checkExportIgnore(repo, paths, [...revisions].map((sha) => [`--source=${sha}`])).excluded;
}

function includesPath(excluded, file) {
  return [...excluded].some((ancestor) => pathWithin(file, ancestor));
}

function readChangedPaths(repo, snapshot, commit) {
  const records = nullRecords(git(repo, [
    "diff-tree", "-r", "--raw", "-z", "--no-commit-id", "--no-renames", ...diffTarget(commit), "--",
  ]));
  const names = [];
  if (records.length % 2 !== 0) throw new Error("Invalid commit change records.");
  for (let index = 0; index < records.length; index += 2) {
    const record = /^:(\d{6}) (\d{6}) ([a-f0-9]+) ([a-f0-9]+) ([A-Z])$/u.exec(records[index]);
    if (!record) throw new Error("Invalid commit change record.");
    const [, oldMode, newMode, before, after, rawStatus] = record;
    const file = records[index + 1];
    const status = changeStatus.get(rawStatus);
    if (!status || !allowed(snapshot, file) || ![oldMode, newMode].every((mode) => mode === "000000" || regularGitMode.test(mode))) continue;
    if (!gitSha.test(before) || !gitSha.test(after)) throw new Error("Invalid object in change record.");
    names.push({ file, status, rawStatus, before: oldMode === "000000" ? undefined : before, after: newMode === "000000" ? undefined : after });
  }
  const excluded = archived(repo, snapshot, commit, names.map((entry) => entry.file));
  return {
    total: records.length / 2,
    entries: names.filter((entry) => !includesPath(excluded, entry.file)),
  };
}

function blob(repo, sha) {
  if (!sha) return undefined;
  const bytes = git(repo, ["cat-file", "blob", sha], { maxBuffer: MAX_FILE_BYTES + 1 });
  if (!bytes || bytes.length > MAX_FILE_BYTES) return null;
  try {
    textFile(bytes);
    return bytes;
  } catch {
    return null;
  }
}

function approvedTexts(scanOptions, artifacts, deadline) {
  const seconds = Math.max(1, Math.min(6, Math.ceil((deadline - Date.now()) / 1000)));
  const stage = mkdtempSync(path.join(os.tmpdir(), "repo-mcp-history-"));
  try {
    for (const [relative, bytes] of artifacts) {
      if (bytes === undefined) continue;
      const target = path.join(stage, relative);
      mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
    }
    return !scanDirectory(stage, { ...scanOptions, seconds }).findings.length;
  } finally {
    rmSync(stage, { recursive: true });
  }
}

function checkedPatches(repo, scanOptions, commit, deadline) {
  const results = new Map();
  return (entry, includeText = false) => {
    if (!includeText && results.has(entry.file)) return results.get(entry.file);
    const before = blob(repo, entry.before);
    const after = blob(repo, entry.after);
    let allowedPatch = null;
    if (before !== null && after !== null) {
      const result = gitResult(repo, [
        "diff-tree", "-r", "-p", "--no-commit-id", "--no-renames", "--no-ext-diff", "--no-textconv",
        "--no-color", "--text", "--unified=3", "--src-prefix=a/", "--dst-prefix=b/",
        // A literal path also selects its descendants. Across a file/directory swap
        // descendants have the opposite change direction and must be checked separately.
        "--diff-filter=" + entry.rawStatus, ...diffTarget(commit), "--", entry.file,
      ], { maxBuffer: MAX_PATCH_BYTES + 1 });
      if (result.error?.code !== "ENOBUFS") {
        if (result.status !== 0) throw new Error("Git commit patch unavailable.");
        const bytes = result.stdout;
        if (bytes.length && bytes.length <= MAX_PATCH_BYTES && approvedTexts(scanOptions, [
          [`parent/${entry.file}`, before], [`source/${entry.file}`, after], [`patch/commit/${entry.file}`, bytes],
        ], deadline)) allowedPatch = includeText ? { text: textFile(bytes), sha256: sha256(bytes) } : true;
      }
    }
    results.set(entry.file, allowedPatch === null ? null : true);
    return allowedPatch;
  };
}

function firstShared(entries, patch, deadline, start = 0, budget = changeWindow) {
  let index = start;
  while (index < entries.length && index < start + budget) {
    if (index > start && Date.now() >= deadline) break;
    const entry = entries[index++];
    if (patch(entry) !== null) return { first: entry };
  }
  return index < entries.length ? { resume: index } : {};
}

function subject(repo, scanOptions, commit, deadline) {
  const result = gitResult(repo, ["show", "-s", "--no-notes", "--no-show-signature", "--format=%s", commit.sha, "--"],
    { maxBuffer: 8192, timeout: 3000 });
  if (result.status !== 0 || Date.now() >= deadline) return undefined;
  let title;
  try {
    title = textFile(result.stdout).trim();
  } catch {
    return undefined;
  }
  if (!title || !approvedTexts(scanOptions, [["metadata/subject.txt", title]], deadline)) return undefined;
  return Array.from(title).slice(0, 240).join("");
}

export function historyReader(repo, scanOptions = {}) {
  if (!scanOptions || typeof scanOptions !== "object" || Array.isArray(scanOptions)) throw new TypeError("Expected scanner options.");
  const { offset, nextPage } = pagination();
  return {
    list(snapshot, { cursor, limit = 8 }) {
      const start = offset(snapshot, "history", cursor);
      if (start === undefined) return invalidCursor;
      const deadline = Date.now() + callBudgetMs;
      const head = snapshot.manifest.head;
      const window = commits(repo, head, ["--topo-order", `--skip=${start.index}`, `--max-count=${historyWindow + 1}`]);
      const visible = [];
      let scanned = 0;
      for (const commit of window.slice(0, historyWindow)) {
        if (visible.length >= limit || (scanned && Date.now() >= deadline)) break;
        const { total, entries } = readChangedPaths(repo, snapshot, commit);
        const patch = checkedPatches(repo, scanOptions, commit, deadline);
        const { first, resume } = firstShared(entries, patch, deadline, scanned ? 0 : start.candidate);
        if (resume !== undefined) {
          return {
            source: commitSource, head, commits: visible,
            ...nextPage(snapshot, "history", { index: start.index + scanned, candidate: resume }, true),
          };
        }
        scanned++;
        if (!first) continue;
        const row = { sha: commit.sha, committedAt: commit.committedAt, path: first.file, comparison: comparison(commit) };
        // Limit title sharing to small commits whose entire change has been checked.
        if (total === entries.length && total <= 3 && entries.every((entry) => Date.now() < deadline && patch(entry) !== null)) {
          const name = subject(repo, scanOptions, commit, deadline);
          if (name !== undefined) row.subject = name;
        }
        visible.push(row);
      }
      return {
        source: commitSource, head, commits: visible,
        ...nextPage(snapshot, "history", { index: start.index + scanned }, scanned < window.length),
      };
    },

    diff(snapshot, input, lineSlice) {
      const { sha, path: file, cursor, limit = 12 } = input;
      const hasRange = ["startLine", "startColumn", "endLine"].some((field) => input[field] !== undefined);
      if ((file && (cursor !== undefined || input.limit !== undefined)) || (!file && hasRange)) {
        return { error: "INVALID_COMMIT_DIFF_REQUEST" };
      }
      const key = `diff:${sha}`;
      const start = offset(snapshot, key, cursor);
      if (start === undefined) return invalidCursor;
      const commit = selectedCommit(repo, snapshot, sha);
      if (!commit) return unavailable;
      const deadline = Date.now() + callBudgetMs;
      const { entries } = readChangedPaths(repo, snapshot, commit);
      const patch = checkedPatches(repo, scanOptions, commit, deadline);
      const base = { source: commitSource, sha, comparison: comparison(commit) };
      if (file) {
        const entry = entries.find((candidate) => candidate.file === file);
        if (!entry) return unavailable;
        const content = patch(entry, true);
        return content === null ? unavailable : {
          ...base, path: file, status: entry.status, sha256: content.sha256, ...lineSlice(content.text, input),
        };
      }
      const files = [];
      let scanned = 0;
      for (const entry of entries.slice(start.index, start.index + changeWindow)) {
        if (files.length >= limit || (scanned && Date.now() >= deadline)) break;
        scanned++;
        if (patch(entry) !== null) files.push({ path: entry.file, status: entry.status });
      }
      const index = start.index + scanned;
      const visible = Boolean(files.length || start.visible);
      // Do not disclose commit metadata until an approved patch has been found.
      if (!visible && index === entries.length) return unavailable;
      return {
        ...(visible ? base : {}), files,
        ...nextPage(snapshot, key, { index, visible }, index < entries.length),
      };
    },

    readSource(snapshot, input, lineSlice) {
      const { sha, path: file } = input;
      if (!allowed(snapshot, file)) return unavailable;
      const commit = selectedCommit(repo, snapshot, sha);
      if (!commit || includesPath(archived(repo, snapshot, commit, [file]), file)) return unavailable;
      const deadline = Date.now() + callBudgetMs;
      const { entries } = readChangedPaths(repo, snapshot, commit);
      const patch = checkedPatches(repo, scanOptions, commit, deadline);
      const changedFile = entries.find((entry) => entry.file === file);
      const key = "source:" + sha + ":" + file;
      const start = offset(snapshot, key, input.cursor);
      if (!start) return invalidCursor;
      const direct = start.index === 0 && changedFile;
      if (!direct || patch(direct) === null) {
        const budget = direct ? changeWindow - 1 : changeWindow;
        const { first, resume } = firstShared(entries, patch, deadline, start.index, budget);
        if (resume !== undefined) return { ...nextPage(snapshot, key, { index: resume }, true), pendingVisibility: true };
        if (!first) return unavailable;
      }
      const records = nullRecords(git(repo, ["ls-tree", "-r", "-z", commit.sha, "--", file]));
      if (records.length !== 1) return unavailable;
      const row = /^(100(?:644|755)) blob ([a-f0-9]+)\t(.+)$/u.exec(records[0]);
      if (!row || !gitSha.test(row[2]) || row[3] !== file) return unavailable;
      const bytes = blob(repo, row[2]);
      if (!bytes || !approvedTexts(scanOptions, [[`source/${file}`, bytes]], deadline)) return unavailable;
      return { source: commitSource, sha, path: file, sha256: sha256(bytes), ...lineSlice(textFile(bytes), input) };
    },
  };
}
