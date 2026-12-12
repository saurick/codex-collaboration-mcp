import { z } from "zod";
import path from "node:path";
import { layers, MAX_PATCH_BYTES, SNAPSHOT_ID, patchPath, readFrozen, sha256, textFile } from "./policy.mjs";

const maxGroupFiles = 32;
const maxPageBytes = 16 * 1024;
const maxHunksPerRecord = 64;
const indexCache = new WeakMap();
const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;
const recordColumns = ["file", "layer", "status", "hunkOffset", "hunks", "cue", "entryCandidate"];

function groupFiles(files, directory = "") {
  if (!files.length) return [];
  if (files.length <= maxGroupFiles) return [[directory || ".", files]];
  const direct = [];
  const children = new Map();
  for (const file of files) {
    const child = file.path.slice(directory ? directory.length + 1 : 0).split("/");
    if (child.length === 1) {
      direct.push(file);
      continue;
    }
    const name = directory ? `${directory}/${child[0]}` : child[0];
    if (!children.has(name)) children.set(name, []);
    children.get(name).push(file);
  }
  return [
    ...(direct.length ? [[directory || ".", direct]] : []),
    ...Array.from(children, ([name, rows]) => groupFiles(rows, name)).flat(),
  ];
}

function patchIndex(snapshot, file, layer, entry) {
  const bytes = readFrozen(snapshot.root, patchPath(layer, file, entry), MAX_PATCH_BYTES, entry);
  const hunks = [];
  let added;
  let removed;
  for (const [index, line] of textFile(bytes).split("\n").entries()) {
    const match = hunkHeader.exec(line);
    if (match) {
      hunks.push([index + 1, Number(match[1]), Number(match[2] ?? 1), Number(match[3]), Number(match[4] ?? 1)]);
    } else if (hunks.length && (line[0] === "+" || line[0] === "-")) {
      const cue = line.slice(1, 73).trim().toWellFormed();
      if (cue && line[0] === "+") added ??= cue;
      if (cue && line[0] === "-") removed ??= cue;
    }
  }
  return { hunks, cue: added ?? removed };
}

function isNew(file) {
  return file.staged?.status === "added" || file.working?.status === "untracked";
}

function isEntryCandidate(file) {
  return isNew(file) && /^(?:[^/]+\.html|(?:entry|main|index)\.[cm]?[jt]sx?|main\.go)$/iu.test(path.posix.basename(file.path));
}

function compactRecord(record) {
  const file = record.directory === "." ? record.path : record.path.slice(record.directory.length + 1);
  return [file, record.layer, record.status, record.hunkOffset, record.hunks,
    ...(record.entryCandidate ? [record.cue ?? null, true] : record.cue ? [record.cue] : [])];
}

function buildIndex(snapshot) {
  const files = snapshot.manifest.files.filter((file) => file.staged || file.working);
  const groups = new Map();
  const pages = [];
  let page = [];
  let pageDirectory;
  let pageBytes = 0;
  let patchCount = 0;
  let hunkCount = 0;

  const finishPage = () => {
    if (!page.length) return;
    const number = pages.length + 1;
    const byDirectory = new Map();
    for (const record of page) {
      if (!byDirectory.has(record.directory)) byDirectory.set(record.directory, []);
      byDirectory.get(record.directory).push(compactRecord(record));
    }
    const sections = Array.from(byDirectory, ([directory, records]) => ({ directory, records }));
    const receipt = sha256(JSON.stringify([snapshot.snapshotId, number, sections]));
    pages.push({ page: number, receipt, records: page, sections });
    page = [];
    pageDirectory = undefined;
    pageBytes = 0;
  };

  const append = (record) => {
    const bytes = Buffer.byteLength(JSON.stringify(compactRecord(record))) + 1;
    const directoryBytes = Buffer.byteLength(JSON.stringify({ directory: record.directory, records: [] })) + 1;
    if (pageBytes + bytes + (pageDirectory === record.directory ? 0 : directoryBytes) > maxPageBytes) finishPage();
    if (pageDirectory !== record.directory) pageBytes += directoryBytes;
    page.push(record);
    pageBytes += bytes;
    pageDirectory = record.directory;
  };

  for (const [directory, members] of groupFiles(files)) {
    const entryCandidates = members.filter(isEntryCandidate).map((file) => file.path);
    const newFiles = members.filter(isNew);
    const examples = Array.from(new Set([...entryCandidates, ...newFiles.map((file) => file.path), members[0].path])).slice(0, 2);
    const summary = { directory, files: members.length, patches: 0, hunks: 0, newFiles: newFiles.length, examples };
    groups.set(directory, { summary, paths: new Set(members.map((file) => file.path)), entryCandidates });

    for (const file of members) {
      for (const layer of layers) {
        const entry = file[layer];
        if (!entry) continue;
        const { hunks, cue } = patchIndex(snapshot, file.path, layer, entry);
        summary.patches++;
        summary.hunks += hunks.length;
        patchCount++;
        hunkCount += hunks.length;
        for (let start = 0; start < Math.max(1, hunks.length); start += maxHunksPerRecord) {
          append({
            directory, path: file.path, layer, status: entry.status,
            hunkOffset: start, hunks: hunks.slice(start, start + maxHunksPerRecord),
            ...(start === 0 && cue ? { cue } : {}),
            ...(isEntryCandidate(file) ? { entryCandidate: true } : {}),
          });
        }
      }
    }
  }
  finishPage();
  return { groups, pages, totals: { files: files.length, patches: patchCount, hunks: hunkCount, groups: groups.size } };
}

function changeIndex(snapshot) {
  if (!indexCache.has(snapshot)) indexCache.set(snapshot, buildIndex(snapshot));
  return indexCache.get(snapshot);
}

const worktreeOnly = {
  error: "WORKTREE_SNAPSHOT_REQUIRED",
  message: "当前快照不含工作区差异，请选取本轮工作区快照。",
};
const coverageScope = { snapshotKind: "worktree", coverageScope: "change_index" };

export function reviewChangeIndex(snapshot, { page }) {
  if ((snapshot.manifest.snapshotKind ?? "worktree") !== "worktree") return { ...worktreeOnly, snapshotKind: snapshot.manifest.snapshotKind };
  const index = changeIndex(snapshot);
  if (page !== undefined) {
    const selected = index.pages[page - 1];
    if (!selected) return { error: "REVIEW_PAGE_OUT_OF_RANGE", pageCount: index.pages.length };
    return { ...coverageScope, page: selected.page, sections: selected.sections, receipt: selected.receipt };
  }
  const groups = [];
  let groupBytes = 0;
  const orderedGroups = [...index.groups.values()].sort((a, b) => (
    b.entryCandidates.length - a.entryCandidates.length || b.summary.newFiles - a.summary.newFiles
  ));
  for (const { summary } of orderedGroups) {
    groupBytes += Buffer.byteLength(JSON.stringify(summary)) + 1;
    if (groupBytes > maxPageBytes) break;
    groups.push(summary);
  }
  return {
    ...coverageScope, head: snapshot.manifest.head, capturedAt: snapshot.manifest.capturedAt,
    excluded: snapshot.manifest.excluded, totals: index.totals, pageCount: index.pages.length,
    recordColumns,
    hunkColumns: ["patchLine", "oldStart", "oldCount", "newStart", "newCount"],
    groups, groupsTruncated: groups.length !== index.groups.size,
  };
}

export function verifyChangeCoverage(snapshot, { pages, summaries }) {
  if ((snapshot.manifest.snapshotKind ?? "worktree") !== "worktree") return { ...worktreeOnly, snapshotKind: snapshot.manifest.snapshotKind, complete: false };
  const index = changeIndex(snapshot);
  const seenPages = new Set();
  const invalidPages = [];
  for (const { page, receipt } of pages) {
    if (seenPages.has(page) || index.pages[page - 1]?.receipt !== receipt) invalidPages.push(page);
    else seenPages.add(page);
  }

  const missingPages = [];
  const unreadFiles = new Set();
  const unreadPatches = new Set();
  let unreadHunks = 0;
  for (const page of index.pages) {
    if (seenPages.has(page.page)) continue;
    missingPages.push(page.page);
    for (const record of page.records) {
      unreadFiles.add(record.path);
      unreadPatches.add(`${record.layer}\0${record.path}`);
      unreadHunks += record.hunks.length;
    }
  }

  const summarized = new Set();
  const invalidGroups = [];
  const missingEntryCandidates = [];
  for (const { directory, evidencePaths } of summaries) {
    const group = index.groups.get(directory);
    if (!group || summarized.has(directory) || evidencePaths.some((file) => !group.paths.has(file))) {
      invalidGroups.push(directory);
      continue;
    }
    summarized.add(directory);
    const evidence = new Set(evidencePaths);
    missingEntryCandidates.push(...group.entryCandidates.filter((file) => !evidence.has(file)));
  }
  const missingGroups = [...index.groups.keys()].filter((directory) => !summarized.has(directory));
  return {
    ...coverageScope,
    complete: ![missingPages, invalidPages, missingGroups, invalidGroups, missingEntryCandidates].some((items) => items.length),
    totals: index.totals,
    indexedCoverage: {
      files: index.totals.files - unreadFiles.size, patches: index.totals.patches - unreadPatches.size,
      hunks: index.totals.hunks - unreadHunks, groups: summarized.size,
    },
    missingPages, invalidPages, missingGroups, invalidGroups, missingEntryCandidates,
  };
}

export function registerReviewTools({ register, identifier, repositoryPath, range, readSource, readDiff }) {
  const pageNumber = z.number().int().min(1);
  register("review_change_index", "全量扫描本地变更索引", "不传 page 获取完整扫描计数、目录分组和页数。再用相同 snapshotId 读取每个从 1 开始的 page。各页按目录集中列出文件、差异层、状态和补丁块坐标，列顺序见概览。保留各页末尾的 receipt。entryCandidate 标记新增入口候选。", {
    snapshotId: identifier.optional(), page: pageNumber.optional(),
  }, (snapshot, input) => input.page !== undefined && !input.snapshotId
    ? { error: "SNAPSHOT_ID_REQUIRED" } : reviewChangeIndex(snapshot, input));

  register("read_review_evidence", "按需批读补丁与源码", "同一快照中一次读取最多 6 个补丁或源码片段。kind 为 diff 时按补丁坐标并传 layer。kind 为 source 时按源码行读取。返回的截断指针按项目分别续读。", {
    snapshotId: identifier,
    items: z.array(z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("diff"), path: repositoryPath, layer: z.enum(layers), ...range }).strict(),
      z.object({ kind: z.literal("source"), path: repositoryPath, ...range }).strict(),
    ])).min(1).max(6),
  }, (snapshot, { items }) => ({ items: items.map((item) => ({
    kind: item.kind, ...(item.kind === "diff" ? readDiff(snapshot, item) : readSource(snapshot, item)),
  })) }));

  register("verify_change_coverage", "对账文件、补丁块和分组摘要", "提交读取到的每页 page 与 receipt，以及每个目录组的一句话结论和组内证据路径。新增入口路径也写入 evidencePaths。返回实际索引覆盖和缺少的页、分组或新增入口；complete 为 true 表示对账通过。", {
    snapshotId: identifier,
    pages: z.array(z.object({ page: pageNumber, receipt: z.string().regex(SNAPSHOT_ID) }).strict()),
    summaries: z.array(z.object({
      directory: z.string().min(1).max(400), summary: z.string().trim().min(1).max(400),
      evidencePaths: z.array(repositoryPath).min(1),
    }).strict()),
  }, verifyChangeCoverage);
}

export function reviewOverview(snapshot) {
  if ((snapshot.manifest.snapshotKind ?? "worktree") !== "worktree") return undefined;
  const { totals, pageCount, groups, groupsTruncated } = reviewChangeIndex(snapshot, {});
  return {
    totals, pageCount, groupsTruncated,
    groups: groups.map(({ directory, files, patches, hunks, newFiles }) => ({ directory, files, patches, hunks, newFiles })),
  };
}
