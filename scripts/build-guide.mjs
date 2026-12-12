import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { figures } from "./guide/diagrams.mjs";
import { icons } from "./guide/icons.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFileSync(path.join(root, file), "utf8");
const snippets = Object.create(null);
for (const file of ["README.md", "docs/installation.md", "docs/collaboration.md", "docs/embedding.md"]) {
  const markdown = read(file).replaceAll("\r\n","\n");
  for (const [, key, body] of markdown.matchAll(/<!-- guide:([a-z-]+) -->\n\x60{3}\w+\n([\s\S]*?)\n\x60{3}/gu)) {
    if (key in snippets) throw new Error("Duplicate guide snippet " + key);
    snippets[key] = body;
  }
}
const data = JSON.stringify({ snippets, icons, version: JSON.parse(read("package.json")).version }).replaceAll("<","\\u003c");
const html = read("scripts/guide/layout.html")
  .replace("<!-- style -->", () => "<style>\n" + read("scripts/guide/style.css") + "</style>")
  .replace("<!-- content -->", () => '<script type="application/json" id="content">' + data + '</script>')
  .replace("<!-- app -->", () => "<script>\n" + read("scripts/guide/app.js") + "</script>");

const files = new Map([["docs/guide.html",html], ...Object.entries(figures).map(([name,svg]) => ["docs/figures/" + name + ".svg",svg])]);
for (const [file, source] of files) {
  if (process.argv.includes("--check")) {
    if (read(file) !== source) throw new Error("Stale " + file + ". Run node scripts/build-guide.mjs");
  } else writeFileSync(path.join(root, file), source);
}
console.log(Object.keys(snippets).length + " snippets, " + files.size + " guide files.");
