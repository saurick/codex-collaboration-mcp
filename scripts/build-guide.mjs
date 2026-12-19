import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mobile, overview, review, reviewMobile } from "./guide/diagrams.mjs";
import { snippets } from "./guide/snippets.mjs";
import { icons } from "./guide/icons.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFileSync(path.join(root, file), "utf8");
const pkg = JSON.parse(read("package.json"));
const descriptions = {
  ".": "加载配置、选择版本、注册查询和历史工具",
  "./capture": "捕获工作区、扫描、封存并读回校验",
  "./files": "核对目录、相对路径、文件和快照摘要",
  "./git": "本机可信代码读取 Git 对象、属性和记录",
  "./viewer": "writeSnapshotView 导出离线查看器",
  "./review": "registerReviewTools 注册工作区对账工具",
  "./lifecycle": "createSnapshotManager 管理捕获、切换和撤销",
  "./gitlab": "按本机授权加载 GitLab 只读配置",
  "./receipts": "createReceiptRecorder 生成并复核回执",
  "./tunnel": "核实进程、最近轮询和空闲条件",
};
const modules = Object.fromEntries(Object.keys(pkg.exports).map(key => {
  if (!descriptions[key]) throw Error("Missing module description: " + key);
  return [key === "." ? pkg.name : key.slice(1), descriptions[key]];
}));
const data = JSON.stringify({ snippets, icons, modules, version: pkg.version }).replaceAll("<","\\u003c");
const html = read("scripts/guide/layout.html")
  .replace("<!-- style -->", () => "<style>\n" + read("scripts/guide/style.css") + "</style>")
  .replace("<!-- content -->", () => '<script type="application/json" id="content">' + data + '</script>')
  .replace("<!-- app -->", () => "<script>\n" + read("scripts/guide/app.js") + "</script>");

const files = new Map([
  ["docs/guide.html", html],
  ["docs/overview.svg", overview],
  ["docs/overview-mobile.svg", mobile],
  ["docs/review.svg", review],
  ["docs/review-mobile.svg", reviewMobile],
]);
for (const [file, source] of files) {
  if (process.argv.includes("--check")) {
    if (read(file) !== source) throw new Error("Stale " + file + ". Run node scripts/build-guide.mjs");
  } else writeFileSync(path.join(root, file), source);
}
console.log(Object.keys(snippets).length + " snippets, " + files.size + " guide files.");
