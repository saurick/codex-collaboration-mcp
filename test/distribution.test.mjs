import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = (name) => readFileSync(path.resolve(root, name), "utf8");
const data = (name) => JSON.parse(read(name));

test("marketplace, portable plugin, npm package and both discoverable workflows agree", () => {
  const pkg = data("package.json");
  const marketplace = data(".agents/plugins/marketplace.json");
  const plugin = data("plugin/plugin.json");
  assert.equal(marketplace.plugins.length, 1);
  assert.deepEqual(marketplace.plugins[0].source, { source: "local", path: "./plugin" });
  assert.equal(marketplace.plugins[0].name, plugin.name);
  assert.equal(plugin.version, pkg.version);
  assert.equal(pkg.version, data("npm-shrinkwrap.json").packages[""].version);
  assert.ok(read("README.md").includes(plugin.name + "@" + marketplace.name));
  for (const file of [...Object.values(pkg.bin), ...Object.values(pkg.exports), ...pkg.files]) {
    assert.ok(existsSync(path.join(root, file)), file);
  }
  assert.deepEqual(readdirSync(path.join(root, "plugin/skills")).sort(), ["chat-collaboration", "collaboration-setup"]);
  for (const name of ["chat-collaboration", "collaboration-setup"]) {
    const dir = "plugin/skills/" + name;
    assert.ok(read(dir + "/SKILL.md").startsWith("---\nname: " + name + "\ndescription: "));
    assert.ok(read(dir + "/agents/openai.yaml").includes("$" + name));
  }
});

test("portable collaboration distinguishes permission, target, delivery and independent evidence", () => {
  const policy = read("plugin/skills/chat-collaboration/SKILL.md");
  assert.match(policy, /预授权不跨项目继承/u);
  assert.match(policy, /仅限普通 Chat.*输入.*同一会话 ID.*isWork=false.*初始化消息也不发/u);
  assert.match(policy, /合并入口.*isWork=true.*本轮工具返回/u);
  assert.match(policy, /Shift\+Enter.*消息数.*意外送出立即停输/u);
  assert.match(policy, /read_diff.*本地同版差异/u);
  assert.match(policy, /证据不足先补证.*不通过.*复测.*原标准复验/u);
  assert.doesNotMatch(policy, /plush-toy-erp|g-p-[0-9a-f]{20,}/u);
});

test("all relative Markdown links, explicit anchors and JSON examples resolve in the distribution", () => {
  const files = ["README.md", ...["docs", "plugin/skills"].flatMap((dir) =>
    readdirSync(path.join(root, dir), { recursive: true }).filter((f) => f.endsWith(".md")).map((f) => path.join(dir, f)))];
  for (const file of files) {
    const text = read(file);
    for (const [, json] of text.matchAll(/\x60{3}json\n([\s\S]*?)\x60{3}/gu)) JSON.parse(json);
    for (const [, href] of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/gu)) {
      if (href.startsWith("https://")) continue;
      const [target, anchor] = href.split("#");
      const linked = target ? path.resolve(root, path.dirname(file), target) : path.resolve(root, file);
      assert.ok(linked.startsWith(root + "/") && existsSync(linked), file + " → " + href);
      if (anchor) assert.ok(read(linked).includes('id="' + anchor + '"'), file + " → " + href);
    }
  }
});

test("Pages serves the offline guide without parallel manuals or broken local links", () => {
  const figures = ["overview", "review"].flatMap(name => [name + "-mobile.svg", name + ".svg"]);
  assert.deepEqual(readdirSync(path.join(root,"docs")).sort(), [".nojekyll","guide.html","index.html", ...figures]);
  const landing = read("docs/index.html");
  assert.match(landing,/guide\.html.+location\.hash/u);
  for (const image of figures) {
    assert.ok(read("README.md").includes(`"docs/${image}"`), image);
  }
  for (const file of ["README.md","docs/guide.html","docs/index.html","plugin/skills/collaboration-setup/SKILL.md"]) {
    assert.doesNotMatch(read(file), /docs\/[\w-]+\.md\b/u, file);
  }
});

test("the single-file guide and README illustrations match their sources", () => {
  execFileSync(process.execPath, ["scripts/build-guide.mjs", "--check"], { cwd: root });
  const guide = read("docs/guide.html");
  const data = JSON.parse(guide.match(/<script type="application\/json" id="content">(.+?)<\/script>/u)[1]);
  for (const mode of ["chat", "folder", "git"]) {
    const sections = data.snippets["brief-" + mode].split("\n\n");
    assert.equal(sections.length, 3, "Each brief needs a question, scope and criteria.");
    assert.ok(sections.every(section => section.trim()));
  }
  const pkg = JSON.parse(read("package.json"));
  assert.deepEqual(Object.keys(data.modules), Object.keys(pkg.exports).map(k=>k==="."?pkg.name:k.slice(1)));
  const pins = data.snippets;
  const readme = read("README.md");
  for (const key of ["source", "plugin"]) {
    assert.ok(readme.includes("\n" + pins[key] + "\n"), "README installation differs from guide: " + key);
  }
  assert.equal(JSON.parse(pins.plan).checks[0].kind, "node");
  assert.equal(JSON.parse(pins.gitlab).projectId, 123);
  for (const key of ["plugin","source","pin","archive","probe-folder","probe-git","receipt"]) {
    execFileSync("sh", ["-n"], {input:pins[key]});
  }
  for (const key of ["server","extension"]) {
    execFileSync(process.execPath,["--input-type=module","--check"],{input:pins[key]});
  }
  assert.ok(pins["probe-git"].includes('probe "$cfg" "$snapshot_id" "$head"'));
  assert.ok(pins["probe-folder"].includes('probe "$cfg" "$snapshot_id"'));
  assert.ok(!pins["probe-folder"].includes('"$head"'));
  assert.equal(pins["tunnel-run"], '"$cli" tunnel "$cfg" run');
  assert.equal(pins["tunnel-check"], '"$cli" tunnel "$cfg" check');
});
