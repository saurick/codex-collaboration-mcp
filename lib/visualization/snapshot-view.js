"use strict";

const byId = (id) => document.getElementById(id);
const data = JSON.parse(byId("snapshot-data").textContent);
const count = new Intl.NumberFormat("zh-CN");
const layerTitle = { staged: "暂存", working: "工作区" };
const statusTitle = { added: "新增", modified: "修改", deleted: "删除", untracked: "未跟踪" };
const layerBuckets = [["staged-only", "仅暂存"], ["both-layers", "两层均有"], ["working-only", "仅工作区"]];
const pageSizes = [10, 25, 50];
const sources = data.files.filter((file) => file.source);
const changes = data.files.filter((file) => file.staged || file.working);
const views = data.kind !== "worktree" ? ["source"] : data.review ? ["changes", "source", "review"] : ["changes", "source"];
const changeCatalog = makeCatalog(changes);
const sourceCatalog = makeCatalog(sources);
const state = readLocation();
const expanded = new Set();

function readLocation() {
  const params = new URLSearchParams(location.hash.slice(1));
  const view = params.get("view");
  const size = Number(params.get("size"));
  const layer = params.get("layer");
  const evidenceLayer = params.get("show");
  const reviewPage = Number(params.get("indexPage"));
  return {
    view: views.includes(view) ? view : changes.length ? "changes" : "source",
    query: (params.get("q") || "").slice(0, 400),
    directory: params.get("dir") || "",
    layer: Object.hasOwn(layerTitle, layer) ? layer : "",
    page: Math.max(0, (Number.parseInt(params.get("page"), 10) || 1) - 1),
    size: pageSizes.includes(size) ? size : 10,
    selected: params.get("file") || "",
    evidenceLayer: Object.hasOwn(layerTitle, evidenceLayer) ? evidenceLayer : "",
    reviewPage: Number.isInteger(reviewPage) && reviewPage > 0 && reviewPage <= data.review?.pageCount ? reviewPage : 0,
  };
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, className, action) {
  const control = element("button", label, className);
  control.type = "button";
  control.addEventListener("click", action);
  return control;
}

function folderPaths(file) {
  const segments = file.path.split("/");
  if (segments.length === 1) return ["."];
  segments.pop();
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

function bucket(file) {
  if (file.staged && file.working) return 1;
  if (file.staged) return 0;
  return 2;
}

function makeCatalog(files) {
  const groups = new Map();
  const root = { name: "", parent: null, depth: 0, total: files.length, children: [] };
  groups.set("", root);
  for (const file of files) {
    let parent = root;
    for (const name of folderPaths(file)) {
      if (!groups.has(name)) {
        const group = { name, parent, depth: parent.depth + 1, total: 0, buckets: [0, 0, 0], children: [] };
        groups.set(name, group);
        parent.children.push(group);
      }
      parent = groups.get(name);
      parent.total++;
      parent.buckets[bucket(file)]++;
    }
  }
  for (const group of groups.values()) group.children.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "zh-CN"));
  return groups;
}

function directoryMatches(file, dir) {
  return dir === "." ? !file.path.includes("/") : !dir || file.path.startsWith(dir + "/");
}

function revealFolder(dir, catalog) {
  for (let row = catalog.get(dir); row?.parent; row = row.parent) expanded.add(row.name);
}

function folderLabel(name) {
  if (name === "") return "全部目录";
  if (name === ".") return "根目录";
  return name.split("/").at(-1);
}

function appendLayerBar(container, values, max, single = false) {
  const track = element("span", undefined, "directory-bar");
  track.setAttribute("aria-hidden", "true");
  values.forEach((value, index) => {
    if (!value) return;
    const mark = element("span", undefined, single ? "source-bar" : layerBuckets[index][0]);
    mark.style.width = (100 * value / max) + "%";
    track.append(mark);
  });
  container.append(track);
}

function renderDirectories(catalog, matching, isSource, filtering) {
  const focused = document.activeElement;
  const keep = focused?.dataset.directory ?? focused?.dataset.expand;
  const expandFocused = focused?.dataset.expand !== undefined;
  const tallies = new Map([["", matching.length]]);
  if (filtering) for (const file of matching) for (const dir of folderPaths(file)) tallies.set(dir, (tallies.get(dir) || 0) + 1);
  const root = catalog.get("");
  const max = root.children[0]?.total || 1;
  const rows = [root];
  function appendVisible(children) {
    for (const row of children) {
      rows.push(row);
      if (expanded.has(row.name)) appendVisible(row.children);
    }
  }
  appendVisible(root.children);
  const select = byId("directory-mobile");
  const mobileFocused = select === focused;
  const labels = (row) => filtering
    ? count.format(tallies.get(row.name) || 0) + " / " + count.format(row.total) : count.format(row.total);
  const choices = rows.map((row) => {
    const item = element("div", undefined, "directory-row");
    item.style.paddingInlineStart = Math.min(30, Math.max(0, row.depth - 1) * 9) + "px";
    if (row.parent && row.children.length) {
      const expansion = button(expanded.has(row.name) ? "−" : "+", "branch-toggle", () => {
        if (expanded.has(row.name)) {
          expanded.delete(row.name);
          if (state.directory.startsWith(row.name + "/")) {
            setFilters({ directory: row.name });
            return;
          }
        } else expanded.add(row.name);
        renderDirectories(catalog, matching, isSource, filtering);
      });
      expansion.dataset.expand = row.name;
      expansion.setAttribute("aria-expanded", String(expanded.has(row.name)));
      expansion.setAttribute("aria-label", (expanded.has(row.name) ? "折叠 " : "展开 ") + row.name);
      item.append(expansion);
    }
    const dir = button(undefined, "directory", () => {
      revealFolder(row.name, catalog);
      setFilters({ directory: row.name });
    });
    dir.dataset.directory = row.name;
    dir.title = row.name === "." || !row.name ? folderLabel(row.name) : row.name;
    dir.setAttribute("aria-pressed", String(state.directory === row.name));
    dir.append(element("span", folderLabel(row.name), "directory-label"), element("span", labels(row), "directory-count"));
    if (row.parent) {
      if (!isSource) dir.title += " · " + row.buckets.map((value, i) => layerBuckets[i][1] + " " + value).join(" · ");
      appendLayerBar(dir, isSource ? [row.total] : row.buckets, max, isSource);
    }
    item.append(dir);
    return item;
  });
  const list = byId("directory-list");
  list.replaceChildren(...choices);
  if (keep !== undefined) [...list.querySelectorAll("button")].find((item) => (
    expandFocused ? item.dataset.expand : item.dataset.directory
  ) === keep)?.focus({ preventScroll: true });
  select.replaceChildren(...rows.map((row) => new Option(
    (row.name && row.name !== "." ? row.name : folderLabel(row.name)) + " · " + labels(row), row.name
  )));
  select.value = state.directory;
  if (mobileFocused) select.focus({ preventScroll: true });
  byId("directory-caption").textContent = filtering ? "匹配数 / 总数 · 条形按一级目录最大总数缩放"
    : "条形按一级目录最大总数缩放";
}

function displayTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "采集时间缺失";
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset" }).format(date);
}

function updateLocation() {
  const next = new URLSearchParams({ view: state.view });
  for (const [key, value] of [
    ["q", state.query], ["dir", state.directory], ["layer", state.layer],
    ["page", state.page ? state.page + 1 : ""], ["size", state.size === 10 ? "" : state.size],
    ["file", state.selected], ["show", state.evidenceLayer], ["indexPage", state.reviewPage],
  ]) if (value) next.set(key, value);
  if (location.hash !== "#" + next) history.replaceState(null, "", "#" + next);
}

function setFilters(values) {
  Object.assign(state, { page: 0 }, values);
  if (values.layer) state.evidenceLayer = values.layer;
  byId("file-scroll").scrollTop = 0;
  render({ keepSelectionVisible: true });
}

function activate(selector, name, current) {
  document.querySelectorAll(selector).forEach((control) => {
    control.setAttribute("aria-pressed", String(control.dataset[name] === current));
  });
}

function statusCell(value, layer) {
  return element("td", statusTitle[value] || "—", "status " + (value === "deleted" ? "removed" : value ? layer : ""));
}

function renderFiles(visible, isSource) {
  const header = element("tr");
  for (const title of isSource ? ["文件", "大小"] : ["文件", "暂存", "工作区"]) {
    const cell = element("th", title, title === "文件" ? "" : "status-column");
    cell.scope = "col";
    header.append(cell);
  }
  byId("files-head").replaceChildren(header);
  byId("files-body").replaceChildren(...visible.map((file) => {
    const row = element("tr");
    if (file.path === state.selected) row.dataset.selected = "";
    const heading = element("th");
    heading.scope = "row";
    const control = button(undefined, "file-path", () => {
      state.selected = file.path;
      render();
      if (matchMedia("(max-width: 690px)").matches) byId("quick-evidence").querySelector("button")?.focus();
      else [...byId("files-body").querySelectorAll("button")].find((item) => item.dataset.path === file.path)?.focus({ preventScroll: true });
    });
    control.dataset.path = file.path;
    control.title = file.path;
    control.setAttribute("aria-label", file.path);
    control.setAttribute("aria-pressed", String(file.path === state.selected));
    const separator = file.path.lastIndexOf("/");
    const mobileName = element("span", undefined, "file-path-mobile");
    mobileName.append(element("span", file.path.slice(separator + 1), "file-name"));
    if (separator >= 0) mobileName.append(element("span", file.path.slice(0, separator), "file-folder"));
    control.append(element("span", file.path, "file-path-full"), mobileName);
    heading.append(control);
    row.append(heading);
    if (isSource) row.append(element("td", count.format(file.source.bytes) + " B", "status number"));
    else row.append(statusCell(file.staged, "staged"), statusCell(file.working, "working"));
    return row;
  }));
}

function detailItem(label, text, asCode = false) {
  const item = element("div");
  const value = element("dd");
  value.append(element(asCode ? "code" : "span", text));
  item.append(element("dt", label), value);
  return item;
}

async function copy(value, status, fallback, manualStatus = status) {
  status.textContent = "";
  manualStatus.textContent = "";
  try {
    await navigator.clipboard.writeText(value);
    status.textContent = "已复制";
  } catch {
    // Clipboard permission may resolve after a different file or index page is selected.
    if (!status.isConnected || status.closest("[hidden]")) return;
    const selectable = typeof fallback === "function" ? fallback() : fallback;
    const range = document.createRange();
    range.selectNodeContents(selectable);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    manualStatus.textContent = "已选中，请手动复制";
    if (manualStatus !== status) manualStatus.scrollIntoView({ block: "center" });
  }
}

function formQuery(name, args) {
  return JSON.stringify({ name, arguments: { snapshotId: data.snapshotId, ...args } }, null, 2);
}

function queryBox(json) {
  const content = element("div");
  const pre = element("pre", json, "query");
  const feedback = element("p", "", "feedback");
  feedback.setAttribute("role", "status");
  const heading = element("div", undefined, "query-heading");
  heading.append(element("h3", "只读查询"), button("复制查询参数", "primary", () => copy(pre.textContent, feedback, pre)));
  content.append(heading, element("p", data.title, "section-note"), feedback, pre);
  return content;
}

function updateEvidence(file, isSource) {
  const panel = byId("evidence-content");
  const quick = byId("quick-evidence");
  quick.hidden = !file;
  if (!file) {
    quick.replaceChildren();
    state.evidenceLayer = "";
    panel.replaceChildren(element("p", "选择文件查看快照中的证据。", "empty"));
    return;
  }
  const details = element("dl", undefined, "evidence-meta");
  details.append(detailItem("文件路径", file.path, true));
  if (data.head) details.append(detailItem("基线提交", data.head.slice(0, 12), true));
  const available = Object.keys(layerTitle).filter((layer) => file[layer]);
  if (!isSource && !available.includes(state.evidenceLayer)) {
    state.evidenceLayer = available.includes(state.layer) ? state.layer : available[0];
  }
  const renderLayer = (layer) => {
    state.evidenceLayer = layer;
    updateEvidence(file, isSource);
    updateLocation();
  };
  const query = isSource ? formQuery("read_source", { files: [{ path: file.path }] })
    : formQuery("read_diff", { path: file.path, layer: state.evidenceLayer });
  const block = queryBox(query);
  if (isSource) {
    details.append(detailItem("字节数", count.format(file.source.bytes)), detailItem("SHA-256", file.source.sha256, true));
    panel.replaceChildren(details, block);
  } else {
    details.append(detailItem("暂存", statusTitle[file.staged] || "—"), detailItem("工作区", statusTitle[file.working] || "—"));
    const heading = element("h3", "选择差异层");
    const choices = element("div", undefined, "evidence-layers");
    choices.setAttribute("role", "group");
    choices.setAttribute("aria-label", "选择要查证的差异层");
    for (const layer of available) {
      const control = button(layerTitle[layer], "layer", () => {
        renderLayer(layer);
        [...panel.querySelectorAll(".evidence-layers button")].find((item) => item.textContent === layerTitle[layer])?.focus();
      });
      control.setAttribute("aria-pressed", String(state.evidenceLayer === layer));
      choices.append(control);
    }
    const boundary = state.evidenceLayer === "staged" ? "基线提交 → 暂存区" : "暂存区 → 工作区";
    panel.replaceChildren(details, heading, choices, element("p", boundary, "section-note layer-boundary"), block);
  }
  const filename = element("strong", file.path.split("/").at(-1), "quick-filename");
  filename.title = file.path;
  const feedback = element("p", "", "feedback quick-feedback");
  feedback.setAttribute("role", "status");
  const controls = element("div", undefined, "quick-controls");
  if (!isSource) {
    const layerPicker = element("select", undefined, "quick-layer");
    layerPicker.setAttribute("aria-label", "快速查询差异层");
    layerPicker.replaceChildren(...available.map((layer) => new Option(layerTitle[layer], layer)));
    layerPicker.value = state.evidenceLayer;
    layerPicker.addEventListener("change", () => {
      renderLayer(layerPicker.value);
      quick.querySelector("select").focus();
    });
    controls.append(layerPicker);
  }
  controls.append(button("复制查询参数", "primary", () =>
    copy(query, feedback, block.querySelector(".query"), block.querySelector(".feedback"))));
  quick.replaceChildren(filename, controls, feedback);
}

function renderReview() {
  const { totals, pageCount, groups, groupsTruncated } = data.review;
  const review = byId("review");
  const columns = [["directory", "目录组"], ["files", "文件"], ["patches", "补丁"], ["hunks", "补丁块"], ["newFiles", "新增文件"]];
  const table = element("table", undefined, "review-table");
  const header = element("tr");
  for (const [key, label] of columns) {
    const th = element("th", label, key === "directory" ? "" : "number");
    th.scope = "col";
    header.append(th);
  }
  const head = element("thead");
  head.append(header);
  const body = element("tbody");
  const cards = element("div", undefined, "review-cards");
  for (const group of groups) {
    const name = group.directory === "." ? "根目录" : group.directory;
    const row = element("tr");
    row.append(element("td", name));
    const definition = element("dl");
    for (const [key, label] of columns.slice(1)) {
      row.append(element("td", count.format(group[key]), "number"));
      definition.append(detailItem(label, count.format(group[key])));
    }
    const card = element("article");
    card.append(element("h3", name), definition);
    cards.append(card);
    body.append(row);
  }
  table.append(head, body);
  const headerLine = element("div", undefined, "review-header");
  headerLine.append(element("h2", "评审索引"), element("span", "实际覆盖未验证", "review-status"));
  const steps = element("ol", undefined, "review-steps");
  for (const step of ["读索引概览", "取齐索引页", "按需查源码和补丁", "核对覆盖回执"]) steps.append(element("li", step));
  review.replaceChildren(headerLine,
    element("p", [count.format(totals.groups) + " 个目录组", count.format(totals.files) + " 个文件",
      count.format(totals.patches) + " 份补丁", count.format(totals.hunks) + " 个补丁块", count.format(pageCount) + " 页"].join(" · "), "section-note"),
    steps, element("p", "目录组沿用索引分组规则。实际覆盖以对账回执为准，入口候选可在索引页查证。", "section-note"));
  const queries = element("div", undefined, "review-query");
  const updateReviewQuery = () => {
    queries.replaceChildren(queryBox(formQuery("review_change_index", state.reviewPage ? { page: state.reviewPage } : {})));
  };
  updateReviewQuery();
  if (pageCount) {
    const field = element("select", undefined, "review-page");
    field.setAttribute("aria-label", "选择索引页");
    field.append(new Option("索引概览", ""));
    for (let page = 1; page <= pageCount; page++) field.append(new Option("第 " + page + " 页", String(page)));
    const setup = element("div", undefined, "review-query-options");
    const label = element("label", "索引查询");
    field.id = "review-page";
    label.htmlFor = field.id;
    setup.append(label, field);
    field.value = state.reviewPage ? String(state.reviewPage) : "";
    field.addEventListener("change", () => {
      state.reviewPage = Number(field.value);
      updateReviewQuery();
      updateLocation();
    });
    review.append(setup);
  }
  review.append(queries);
  if (groups.length) {
    review.append(element("h3", `目录组概览（${count.format(groups.length)} / ${count.format(totals.groups)}）`),
      element("p", "切换页码只更新查询参数，下方概览保持不变。" +
        (groupsTruncated ? "概览已截断，请按页查询完整索引。" : ""), "section-note"));
    const entries = element("div", undefined, "review-entries");
    entries.tabIndex = 0;
    entries.setAttribute("role", "region");
    entries.setAttribute("aria-label", "评审目录组列表");
    entries.append(table, cards);
    review.append(entries);
  } else review.append(element("p", "这个快照没有变更补丁。", "empty"));
}

function render({ keepSelectionVisible = false } = {}) {
  const inReview = state.view === "review";
  byId("workbench").hidden = inReview;
  byId("review").hidden = !inReview;
  activate("#views button", "view", state.view);
  if (inReview) {
    updateLocation();
    return;
  }

  const isSource = state.view === "source";
  const files = isSource ? sources : changes;
  const catalog = isSource ? sourceCatalog : changeCatalog;
  if (!catalog.has(state.directory)) state.directory = "";
  byId("layers").hidden = isSource;
  byId("directory-legend").hidden = isSource || files.length === 0;
  activate("#layers button", "layer", state.layer);
  const query = state.query.trim().toLowerCase();
  const filtering = Boolean(query || (!isSource && state.layer));
  const matchingPaths = files.filter((file) => (isSource || !state.layer || file[state.layer])
    && (!query || file.path.toLowerCase().includes(query)));
  const matching = matchingPaths.filter((file) => directoryMatches(file, state.directory));
  renderDirectories(catalog, matchingPaths, isSource, filtering);

  const pages = Math.max(1, Math.ceil(matching.length / state.size));
  const savedIndex = matching.findIndex((file) => file.path === state.selected);
  if (keepSelectionVisible && savedIndex >= 0) state.page = Math.floor(savedIndex / state.size);
  state.page = Math.min(pages - 1, state.page);
  const visible = matching.slice(state.page * state.size, (state.page + 1) * state.size);
  const selected = visible.find((file) => file.path === state.selected) || visible[0];
  if (selected?.path !== state.selected) state.evidenceLayer = state.layer;
  state.selected = selected?.path || "";
  byId("file-scroll").hidden = !visible.length;
  byId("files-empty").hidden = visible.length > 0;
  byId("files-empty").textContent = files.length ? "当前筛选没有匹配文件。" : isSource ? "此快照没有可读源码。" : "此快照没有暂存区或工作区变更。";
  renderFiles(visible, isSource);
  updateEvidence(selected, isSource);
  byId("pagination").hidden = !visible.length;
  byId("page-move").hidden = pages === 1;
  byId("page-previous").disabled = state.page === 0;
  byId("page-next").disabled = state.page + 1 >= pages;
  byId("page-number").max = String(pages);
  byId("page-number").value = String(state.page + 1);
  byId("page-summary").textContent = count.format(matching.length) + " 个文件";
  byId("page-count").textContent = "/ " + count.format(pages) + " 页";
  byId("announcements").textContent = visible.length ? "" : byId("files-empty").textContent;
  updateLocation();
}

byId("brand").textContent = data.title;
document.title = data.title + " · 快照查看器";
const capture = byId("capture-time");
capture.textContent = displayTime(data.capturedAt);
capture.dateTime = data.capturedAt;
capture.title = data.capturedAt;
byId("capture-kind").textContent = { committed: "已提交快照", folder: "文件夹快照", worktree: "工作区快照" }[data.kind];
if (data.kind !== "worktree") {
  byId("views").querySelector('[data-view="changes"]').hidden = true;
  for (const name of ["changed", "staged", "working"]) byId("count-" + name).parentElement.hidden = true;
}
if (data.kind === "folder") {
  byId("view-title").textContent = "文件夹快照";
  byId("head").parentElement.hidden = true;
  byId("full-head").closest("div").hidden = true;
  byId("views").querySelector('[data-view="source"]').textContent = "文件";
  byId("count-source").previousElementSibling.textContent = "可读文件";
}
for (const [name, value] of [["head", data.head], ["snapshot", data.snapshotId]]) {
  if (!value) continue;
  const field = byId(name === "snapshot" ? "snapshot-id" : name);
  field.textContent = value.slice(0, 12);
  field.title = value;
  const full = byId("full-" + name);
  full.textContent = value;
  const control = byId("copy-" + name);
  control.addEventListener("click", async () => {
    await copy(value, byId("identity-feedback"), () => {
      byId("identity-details").open = true;
      return full;
    });
  });
}
const globalBuckets = [0, 0, 0];
for (const file of changes) globalBuckets[bucket(file)]++;
for (const [id, value] of [
  ["source", sources.length], ["changed", changes.length],
  ["staged", globalBuckets[0] + globalBuckets[1]], ["working", globalBuckets[1] + globalBuckets[2]],
]) byId("count-" + id).textContent = count.format(value);
if (changes.length) {
  const distribution = byId("composition");
  distribution.hidden = false;
  appendLayerBar(distribution, globalBuckets, changes.length);
  const legend = byId("composition-key");
  globalBuckets.forEach((value, index) => legend.append(element("span", layerBuckets[index][1] + " " + count.format(value), layerBuckets[index][0])));
}
const reasons = { scope: "路径授权范围外", exportIgnore: "导出规则排除", nonRegular: "非常规文件", nonText: "非文本文件", overSize: "超过大小限制", secretScan: "密钥扫描暂扣" };
const measured = Object.entries(data.excluded).filter(([key]) => Object.hasOwn(reasons, key));
if (measured.length) {
  byId("excluded").hidden = false;
  byId("excluded-summary").textContent = "排除项 · 按原因查看";
  byId("excluded-reasons").replaceChildren(...measured.map(([key, value]) => detailItem(reasons[key], count.format(value))));
}
if (data.review) {
  byId("views").querySelector('[data-view="review"]').hidden = false;
}
for (const control of byId("views").querySelectorAll("button")) control.addEventListener("click", () => setFilters({ view: control.dataset.view }));
for (const control of byId("layers").querySelectorAll("button")) control.addEventListener("click", () => setFilters({ layer: control.dataset.layer }));
byId("directory-mobile").addEventListener("change", (event) => {
  revealFolder(event.target.value, state.view === "source" ? sourceCatalog : changeCatalog);
  setFilters({ directory: event.target.value });
});
byId("path-search").maxLength = 400;
byId("path-search").addEventListener("input", (event) => setFilters({ query: event.target.value }));
byId("page-size").addEventListener("change", (event) => setFilters({ size: Number(event.target.value) }));
byId("page-number").addEventListener("change", (event) => turnPage(Math.max(0, (Number.parseInt(event.target.value, 10) || 1) - 1)));
function turnPage(page) {
  state.page = page;
  byId("file-scroll").scrollTop = 0;
  render();
}
byId("page-previous").addEventListener("click", () => turnPage(state.page - 1));
byId("page-next").addEventListener("click", () => turnPage(state.page + 1));
function renderFromLocation() {
  Object.assign(state, readLocation());
  byId("path-search").value = state.query;
  byId("page-size").value = String(state.size);
  if (data.review) renderReview();
  revealFolder(state.directory, state.view === "source" ? sourceCatalog : changeCatalog);
  render({ keepSelectionVisible: true });
}
window.addEventListener("hashchange", renderFromLocation);
renderFromLocation();
