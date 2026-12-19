import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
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
const guide = pathToFileURL(path.join(docs, "guide.html")).href;
const modes = ["git", "folder", "chat"];
const topics = ["start", "install", "check", "collaborate", "snapshots", "review", "tools", "maintain", "embed", "faq"];
const target = (topic, mode) => "#" + topic + "-" + mode;

async function open(page, topic, mode) {
  const hash = target(topic, mode);
  await page.goto(guide + hash);
  await page.locator('#rail a[aria-current=page][href="' + hash + '"]').waitFor({state:"attached"});
  assert.equal(await page.getAttribute(".mode[aria-pressed=true]", "data-mode"), mode);
}
async function geometry(page, label) {
  const out = await page.evaluate(() => {
    const beyond = [...document.querySelectorAll("main *")].filter((el) =>
      el.getBoundingClientRect().right > innerWidth + 1 && el.getBoundingClientRect().width > 0);
    return { overflow: document.documentElement.scrollWidth > innerWidth,
      beyond: beyond.slice(0,4).map(el=>el.id || el.tagName) };
  });
  assert.deepEqual(out, {overflow:false,beyond:[]}, label + " " + JSON.stringify(out));
  assert.deepEqual(errors, []);
}
async function checkArtwork() {
  const page = await browser.newPage({offline:true});
  const figures = readdirSync(docs).filter(f=>f.endsWith(".svg"));
  assert.ok(figures.includes("overview.svg"));
  const readme = readFileSync(path.join(root,"README.md"),"utf8");
  const links = Array.from(readme.matchAll(/https:\/\/saurick\.github\.io\/codex-collaboration-mcp\/(#[\w-]+)?/gu), m=>m[1] || "");
  assert.ok(links.includes(""));
  for (const hash of new Set(links)) {
    await page.goto(pathToFileURL(path.join(docs,"index.html")).href+hash);
    await page.waitForURL(guide+hash);
    if (hash) assert.equal(await page.locator(`#rail [href="${hash}"][aria-current=page]`).count(),1,hash);
  }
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
  console.log("Checked",links.length,"README guide links and",figures.length,"SVG illustrations");
}

async function checkChannels(page, width) {
  const cases = {
    read: { history:"api", cut:"api", image:"web", page:"api" },
    send: { first:"web", upload:"web", text:"api", model:"web", strict:"stop", blocked:"stop" },
    wait: { pending:"api", lost:"stop", done:"api" },
    rename: { title:"api", keep:"stop" },
  };
  for (const [task, states] of Object.entries(cases)) {
    await page.click("[data-task="+task+"]");
    for (const [id,channel] of Object.entries(states)) {
      const selected = page.locator("[data-case="+id+"]");
      await selected.click();
      assert.equal(await selected.getAttribute("aria-pressed"),"true");
      assert.equal(await page.locator("[data-case][aria-pressed=true]").count(),1);
      const diagram = page.locator(".route-demo");
      assert.equal(await diagram.getAttribute("data-channel"),channel);
      assert.equal(await diagram.locator("li").count(),3);
      assert.equal(await diagram.locator("li:nth-child(2) .row").innerText(),
        {api:"内置接口", web:"官方网页", stop:task==="rename"?"不改名":"暂停发送"}[channel]);
      const text = await diagram.innerText();
      if (id==="cut") assert.match(text,/maxOutputCharsPerItem/u);
      if (id==="pending") assert.match(text,/read_thread/u);
      if (id==="lost") assert.match(text,/不.*重发/u);
      if (id==="strict") {
        assert.match(text,/isWork=false/u);
        assert.match(text,/不发初始化消息/u);
      }
      if (id==="text") assert.match(text,/send_message_to_thread/u);
      if (id==="history") assert.match(text,/不发消息/u);
      assert.ok((await page.locator("#preview").textContent()).startsWith("sample-git"));
      await geometry(page, [width,task,id].join(" "));
    }
  }
  await page.click("#search");
  await page.fill("#query","send_message_to_thread");
  await page.locator("#query").press("Enter");
  await page.locator('[data-case=text][aria-pressed=true]').waitFor();
  assert.equal(await page.isVisible("#finder"),false);
  await page.click("[data-case=upload]");
  await page.click(".mode[data-mode=chat]");
  await page.locator('[data-channel=stop]').waitFor();
  await page.click(".mode[data-mode=git]");
  await page.locator('[data-channel=web]').waitFor();
  await page.click("[data-task=read]");
}

async function exercise(page, width, height) {
  const clipboard = width === 1920 || width === 768;
  const copied = () => page.evaluate(()=>window.copied || window.getSelection().toString().trim());
  await page.addInitScript(enabled=>Object.defineProperty(navigator,"clipboard",{
    value:enabled ? {writeText:async text=>{ window.copied=text; }} : undefined,
  }),clipboard);
  await page.goto(pathToFileURL(path.join(docs,"index.html")).href+"#review-folder");
  await page.waitForURL(guide+"#review-folder");
  const offline = await page.getAttribute("#rail [download]","href");
  assert.equal(new URL(offline,guide).href,guide);
  await page.getByRole("heading",{name:"评审与验收",level:1}).waitFor();
  assert.equal(await page.locator('a[href="#review-folder"][aria-current=page]').count(),1);
  await open(page,"start","git");
  if (output && [1920,390,1366].includes(width)) {
    await page.screenshot({path:path.join(output,"guide-"+width+".png")});
  }
  for (const mode of modes) {
    await page.click("[data-mode="+mode+"]");
    await page.locator(".mode[data-mode="+mode+"][aria-pressed=true]").waitFor();
    assert.ok(await page.locator("#onboard").evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    assert.equal(await page.locator("#steps li").count(),3);
    await page.click("#onboard");
    assert.equal(await page.innerText("#onboard span"),clipboard?"已复制":"已选中");
    const request=await copied();
    assert.ok(request.includes("https://github.com/saurick/codex-collaboration-mcp"));
    assert.ok(request.includes("$chat-collaboration"));
    assert.equal(request.includes("$collaboration-setup"),mode!=="chat");
    assert.equal(request,(await page.innerText("#example")).trim());
    for (const tab of ["shell","verify"]) {
      await page.click("[data-tab="+tab+"]");
      const text=await page.innerText("#example");
      if (tab==="shell") {
        assert.ok(text.includes(mode==="chat"?"plugin add":"doctor "+mode));
        if (mode!=="chat") {
          assert.ok(text.includes('probe "$cfg" "$snapshot_id"'+(mode==="git"?' "$head"':"")));
          assert.ok(text.includes("ready=true") && text.includes("sourceRead=true"));
          assert.equal(text.includes('"$head"'),mode==="git");
        }
      }
      await page.click("#copy");
      assert.equal(await page.innerText("#copy-label"),clipboard?"已复制":"已选中");
      assert.equal(await copied(),text.trim());
      await geometry(page,[width,mode,tab].join(" "));
    }
    await page.click("#onboard");
    assert.equal(await copied(),request);
  }
  await page.reload();
  assert.equal(await page.getAttribute(".mode[aria-pressed=true]","data-mode"),"chat");

  for (const mode of modes) {
    for (const topic of topics) {
      await open(page,topic,mode);
      if (output && [1920,390].includes(width) && mode==="git" &&
        ["review","snapshots","collaborate","check"].includes(topic)) {
        await page.screenshot({path:path.join(output,topic+"-"+width+".png")});
      }
      if (topic==="collaborate") {
        const area=page.locator("[data-field='0']");
        assert.ok(!(await area.inputValue()).includes("sample-"));
        const inputs = await page.locator("[data-field]").all();
        assert.equal(inputs.length,3);
        for (const field of inputs) assert.ok((await field.inputValue()).trim());
        assert.equal(await page.locator("#preview").textContent(),
          (await Promise.all(inputs.map(field=>field.inputValue()))).join("\n\n"));
        await area.fill("sample-"+mode+" <b>test</b>");
        assert.equal(await page.locator("#preview b").count(),0);
        await page.click("[data-action=preview]");
        assert.ok((await copied()).startsWith("sample-"+mode+" <b>test</b>"));
        if (mode==="git") await checkChannels(page,width);
      }
      if (topic==="check" || topic==="review") {
        const item=page.locator(".checkline input").first();
        assert.equal(await item.isChecked(),false);
        await item.check();
        assert.match(await page.innerText("#done"),/^1 \//u);
        await page.click("[data-action=report]");
        assert.match(await copied(),/已核对/u);
        await page.click("[data-action=reset]");
        assert.equal(await item.isChecked(),false);
        assert.equal(await page.locator("#report").count(),0);
      }
      if (topic==="review" && mode==="git") {
        await page.click("[data-coverage=full]");
        assert.equal(await page.locator(".full progress").count(),4);
        assert.match(await page.innerText("#body"),/complete=true/u);
        for(const value of ["stale","incomplete","ready"]) await page.click("[data-result="+value+"]");
        await page.locator(".checkline input").first().check();
        assert.equal(await page.locator(".counters progress").first().evaluate(el=>el.value===el.max),true);
      }
      if (topic==="snapshots" && mode!=="chat") {
        assert.equal(await page.locator("[data-version=commit]").count(),mode==="git"?1:0);
        for(const k of ["switch","revoke","fix"]) {
          await page.click("[data-version="+k+"]");
          assert.equal(await page.locator(".state-box:last-child .pinned").count(),k==="revoke"?1:2);
        }
      }
      if (topic==="maintain" && mode!=="chat") {
        await page.click("[data-platform=linux]");
        assert.match(await page.innerText("#body"),/systemctl/u);
        await page.click("[data-platform=mac]");
        assert.match(await page.innerText("#body"),/launchctl/u);
      }
      if (topic==="install" && mode!=="chat") {
        for (const verb of ["run","check"]) {
          const lines=await page.locator(".snippet pre").allTextContents();
          assert.ok(lines.includes('"$cli" tunnel "$cfg" '+verb));
        }
      }
      if (topic==="embed") {
        assert.deepEqual(await page.locator(".tiers progress").evaluateAll(nodes=>nodes.map(n=>n.value)),[3,4,7,10,14]);
      }
      if(topic==="tools") assert.equal(await page.locator(".tool-list code").count(),{git:14,folder:3,chat:0}[mode]);
      for (const row of await page.locator("details").all()) {
        if (!(await row.evaluate(el=>el.open))) await row.locator(":scope > summary").click();
        assert.ok(await row.evaluate(el=>el.open));
      }
      if (topic==="tools" && mode==="git") assert.match(await page.innerText("#body"),/gitlab\.example\.org/u);
      await geometry(page,[width,mode,topic].join(" "));
    }
  }
  await open(page,"collaborate","git");
  assert.ok((await page.innerText("#preview")).includes("sample-git"));
  await page.click("[data-action=restore]");
  assert.ok(!(await page.innerText("#preview")).includes("sample-git"));
  await page.keyboard.press("Control+k");
  await page.fill("#query","probe");
  await page.locator("#query").press("Enter");
  await page.waitForURL(guide+"#check-git");
  if (width<=1050) {
    await page.click("#menu");
    await page.click('#drawer a[href="#review-git"]');
    assert.ok(await page.isHidden("#drawer"));
  } else {
    await page.click("[data-action=collapse]");
    await page.click('#rail a[href="#review-git"]');
    await page.click("[data-action=collapse]");
  }
  await page.waitForURL(guide+"#review-git");
  await page.locator("[data-action=appearance]:visible").first().click();
  await page.check("[name=theme][value=light]");
  await page.check("[name=density][value=compact]");
  await page.keyboard.press("Escape");
  await page.reload();
  assert.equal(await page.getAttribute("html","data-theme"),"light");
  assert.equal(await page.getAttribute("html","data-density"),"compact");
  await geometry(page,width+" light compact");
  if (output && width===1920) await page.screenshot({path:path.join(output,"light-review.png")});
}

try {
  await checkArtwork();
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
      await exercise(page,width,height);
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
