import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { writeSnapshotView } from "../lib/visualization/snapshot-view.mjs";

const root = path.resolve(import.meta.dirname, "..");
const deps = path.resolve(process.env.DOCS_TEST_ROOT || root, "node_modules");
const { chromium } = createRequire(path.join(deps, "../package.json"))("playwright");
const temp = mkdtempSync(path.join(tmpdir(), "collab-guide-"));
const browser = await chromium.launch({ headless: true });
const errors = [];
const output = process.env.DOCS_SCREENSHOTS;
const docs = path.join(root, "docs");
const readme = readFileSync(path.join(root, "README.md"), "utf8");
const pictures = [...readme.matchAll(/<picture>[\s\S]*?<\/picture>/gu)].map(match => match[0]);

async function checkBookmarks() {
  const page = await browser.newPage({offline:true});
  const site = "https://saurick.github.io/codex-collaboration-mcp/";
  const repo = "https://github.com/saurick/codex-collaboration-mcp";
  // 在本机拦截两个站点的请求，测试尚未发布的旧书签跳转。
  await page.route(site, route => route.fulfill({path:path.join(docs, "index.html")}));
  await page.route(site + "guide.html", route => route.fulfill({path:path.join(docs, "guide.html")}));
  await page.route(repo, route => route.fulfill({body:"README"}));
  page.setDefaultTimeout(3000);
  for (const [hash, section] of Object.entries({
    "": "start", "start-git": "review-example", "start-folder": "folder", "start-chat": "quick-start",
    "install-git": "files", "install-chat": "quick-start", "check-folder": "check",
    "collaborate-chat": "permissions", "snapshots-git": "snapshots", "review-git": "review-example",
    "tools-git": "development", "embed-git": "development", "maintain-folder": "help", "faq-chat": "help",
    "unknown-chat": "start",
  })) {
    assert.ok(readme.includes(`id="${section}"`), section);
    await page.goto(site + "#" + hash, {waitUntil:"commit"});
    await page.waitForURL(repo + "#" + section);
  }
  await page.goto(pathToFileURL(path.join(docs,"guide.html")).href + "#check-git");
  assert.equal(await page.locator("a").evaluate(link => link.href), pathToFileURL(path.join(root,"README.md")).href + "#check");
  await page.close();
}

async function checkPictures(page, width) {
  const expected = ["overview", "review", "flow"];
  assert.equal(pictures.length, expected.length);
  await page.goto(pathToFileURL(path.join(temp, "pictures.html")).href);
  const sources = await page.locator("img").evaluateAll(images => images.map(image => ({
    file:image.currentSrc.split("/").pop(),
    loaded:image.naturalWidth > 0 && image.width <= innerWidth && Boolean(image.alt),
  })));
  assert.deepEqual(sources, expected.map(name => ({
    file:name + (width <= 640 ? "-mobile.svg" : ".svg"), loaded:true,
  })));
  if (output) await page.screenshot({path:path.join(output,"readme-"+width+".png")});
}

async function checkArtwork() {
  const page = await browser.newPage({offline:true});
  const figures = readdirSync(docs).filter(f=>f.endsWith(".svg"));
  assert.ok(figures.includes("overview.svg"));
  for (const file of figures) {
    await page.goto(pathToFileURL(path.join(docs,file)).href);
    assert.equal(await page.locator("parsererror").count(),0,file);
    // 比较同一视口中的实际位置，包含父级分组的平移和 SVG 缩放。
    const {labels,width,height} = await page.evaluate(()=>{
      const svg = document.querySelector("svg");
      const box = svg.getBoundingClientRect();
      const labels = [...svg.querySelectorAll("text")].map(el=>{
        const {x,y,width,height} = el.getBoundingClientRect();
        return {x:x-box.x,y:y-box.y,width,height};
      });
      return {labels,width:box.width,height:box.height};
    });
    assert.ok(labels.length>=6,file);
    for (const [i,label] of labels.entries()) {
      assert.ok(label.x>=0 && label.y>=0 && label.x+label.width<=width && label.y+label.height<=height && label.height>0,file);
      for (const prior of labels.slice(0,i)) {
        const overlap = label.x < prior.x + prior.width && prior.x < label.x + label.width &&
          label.y < prior.y + prior.height && prior.y < label.y + label.height;
        assert.equal(overlap,false,file+" overlapping labels");
      }
    }
  }
  await page.close();
  console.log("Checked legacy bookmarks and", figures.length, "SVG illustrations");
}

try {
  await checkBookmarks();
  await checkArtwork();
  writeFileSync(path.join(temp, "pictures.html"),
    `<!doctype html><base href="${pathToFileURL(root).href}/"><style>img{max-width:100%}</style>${pictures.join("")}`);
  const snapshot={snapshotId:"b".repeat(64),manifest:{
    snapshotKind:"folder",head:null,capturedAt:"2026-01-01T00:00:00Z",
    files:[{path:"notes/brief.md",source:{sha256:"a".repeat(64),bytes:21}}],
  }};
  const viewer=path.join(temp,"folder.html");
  writeSnapshotView(snapshot,viewer,{title:"Demo"});
  for (const [width,height,scale] of [[1920,1080,2],[1366,880,2],[1024,800,1],[768,950,1],[390,844,3],[320,670,1]]) {
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:scale,offline:true});
    page.setDefaultTimeout(4000);
    page.on("pageerror",error=>errors.push(error.message));
    page.on("request",request=>{if(!request.url().startsWith("file:"))errors.push(request.url());});
    try {
      await checkPictures(page,width);
      await page.goto(pathToFileURL(viewer).href+"#view=changes");
      assert.deepEqual(errors,[]);
      assert.ok(await page.isHidden("#head"));
      assert.ok(await page.isHidden("[data-view=changes]"));
      assert.ok(await page.isVisible("[data-view=source]"));
      assert.match(await page.innerText("#files-body"),/brief\.md/u);
      console.log("OK",width,height,"DPR",scale);
    } finally {await page.close();}
  }
} finally {
  await browser.close();
  rmSync(temp,{recursive:true,force:true});
}
