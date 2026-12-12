import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
const guide = pathToFileURL(path.join(root, "docs/guide.html")).href;
try {
  const pages = ["README.md", "docs/installation.md", "docs/collaboration.md", "docs/embedding.md"];
  const diagrams = pages.flatMap((file) => [...readFileSync(path.join(root, file), "utf8")
    .matchAll(/\x60{3}mermaid\n([\s\S]*?)\x60{3}/gu)].map((match) => match[1]));
  const page = await browser.newPage();
  await page.addScriptTag({ path: path.join(deps, "mermaid/dist/mermaid.min.js") });
  await page.evaluate(async (charts) => {
    window.mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
    for (const [i, chart] of charts.entries()) {
      const { svg } = await window.mermaid.render("diagram" + i, chart);
      if (!svg.includes("<svg") || svg.includes("Syntax error")) throw new Error("Diagram " + i);
    }
  }, diagrams);
  await page.close();
  console.log("Diagrams rendered:", diagrams.length);

  const snapshot = { snapshotId: "b".repeat(64), manifest: {
    snapshotKind: "folder", head: null, capturedAt: "2026-01-01T00:00:00Z",
    files: [{ path: "notes/brief.md", source: { sha256: "a".repeat(64), bytes: 21 } }],
  } };
  const viewer = path.join(temp, "folder.html");
  writeSnapshotView(snapshot, viewer, { title: "Demo" });
  for (const [width, height, scale] of [[1920,1080,2],[1024,800,1],[768,950,1],[390,844,3],[320,670,1]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale, offline: true });
    page.setDefaultTimeout(4000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => { if (!request.url().startsWith("file:")) errors.push(request.url()); });
    await page.addInitScript((enabled) => Object.defineProperty(navigator, "clipboard", {
      value: enabled ? { writeText: async (text) => { window.copied = text; } } : undefined,
    }), width === 1920);
    await page.goto(guide);
    if (output && [1920,390].includes(width)) {
      await page.screenshot({ path: path.join(output, width === 1920 ? "guide-desktop.png" : "guide-mobile.png") });
    }
    if (output && width === 1920) {
      const { x, y, width: w } = await page.locator("main").boundingBox();
      const bottom = await page.locator(".route").evaluate((el) => el.getBoundingClientRect().bottom);
      await page.screenshot({ path: path.join(output, "guide-preview.png"),
        clip: { x: x - 30, y, width: w + 60, height: Math.ceil(bottom - y + 30) } });
    }
    assert.ok(await page.locator("#onboard").evaluate((button) => button.getBoundingClientRect().bottom <= innerHeight));
    for (const mode of ["git", "folder", "chat"]) {
      await page.click("[data-mode=" + mode + "]");
      assert.equal(await page.locator(".modes [aria-pressed=true]").getAttribute("data-mode"), mode);
      assert.equal(await page.locator("#steps li").count(), 3);
      await page.click("#onboard");
      assert.equal(await page.innerText("#onboard"), width === 1920 ? "已复制" : "已选中");
      const request = await page.evaluate(() => window.copied || window.getSelection().toString().trim());
      assert.ok(request.includes("https://github.com/saurick/codex-collaboration-mcp"));
      assert.equal(request, (await page.innerText("#example")).trim());
      assert.equal(request.includes("$collaboration-setup"), mode !== "chat");
      for (const tab of ["task", "shell", "verify"]) {
        await page.click("[data-tab=" + tab + "]");
        const text = await page.innerText("#example");
        assert.ok(text.length > 32);
        if (tab === "shell") assert.ok(text.includes(mode === "chat" ? "plugin add" : "doctor " + mode));
        if (tab === "task") assert.ok(text.includes("$chat-collaboration"));
        if (tab === "shell" && mode !== "chat") {
          assert.ok(text.includes('probe "$cfg" "$snapshot_id"' + (mode === "git" ? ' "$head"' : "")));
          assert.ok(text.includes("ready=true") && text.includes("sourceRead=true"));
          assert.equal(text.includes('"$head"'), mode === "git");
        }
        await page.click("#copy");
        assert.equal(await page.innerText("#copy-label"), width === 1920 ? "已复制" : "已选中");
        assert.equal(await page.evaluate(() => window.copied || window.getSelection().toString().trim()), text.trim());
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), [mode, tab, width].join(" "));
      }
    }
    await page.reload();
    assert.equal(await page.locator(".modes [aria-pressed=true]").getAttribute("data-mode"), "chat");
    for (const row of await page.locator("summary").all()) await row.click();
    assert.equal(await page.locator("details[open]").count(), 4);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(pathToFileURL(viewer).href + "#view=changes");
    assert.deepEqual(errors, []);
    assert.ok(await page.isHidden("#head"));
    assert.ok(await page.isHidden("[data-view=changes]"));
    assert.ok(await page.isVisible("[data-view=source]"));
    assert.match(await page.innerText("#files-body"), /brief\.md/u);
    console.log("OK", width, height, "DPR", scale);
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
