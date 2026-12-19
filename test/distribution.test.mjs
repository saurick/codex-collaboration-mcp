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

test("README owns the guide, including responsive illustrations and setup links", () => {
  execFileSync(process.execPath, ["scripts/build-guide.mjs", "--check"], { cwd: root });
  const readme = read("README.md");
  const figures = ["overview", "review", "flow"].flatMap(name => [name + "-mobile.svg", name + ".svg"]);
  assert.deepEqual(readdirSync(path.join(root, "docs")).sort(), [".nojekyll", "guide.html", "index.html", ...figures].sort());
  for (const image of figures) assert.ok(readme.includes(`"docs/${image}"`), image);
  const setup = read("plugin/skills/collaboration-setup/SKILL.md");
  assert.doesNotMatch(readme + setup, /saurick\.github\.io|docs\/guide\.html/u);
  for (const [, anchor] of setup.matchAll(/github\.com\/saurick\/codex-collaboration-mcp#([\w-]+)/gu)) {
    assert.ok(readme.includes(`id="${anchor}"`), anchor);
  }
});

test("README examples parse and both file modes verify the right snapshot", () => {
  const readme = read("README.md");
  const blocks = lang => [...readme.matchAll(/```(\w+)\n([\s\S]*?)\n```/gu)]
    .filter(match => match[1] === lang).map(match => match[2]);
  const scripts = blocks("sh");
  for (const input of scripts) execFileSync("sh", ["-n"], {input});
  const examples = blocks("js");
  assert.equal(examples.length, 2);
  for (const input of examples) execFileSync(process.execPath, ["--input-type=module", "--check"], {input});
  const examplesJSON = blocks("json").map(input => JSON.parse(input));
  assert.ok(examplesJSON.some(value => value.checks?.[0].kind === "node"));
  assert.ok(examplesJSON.some(value => value.projectId === 123));
  for (const verb of ["run", "check"]) assert.ok(scripts.includes(`"$cli" tunnel "$cfg" ${verb}`));
  const probes = scripts.filter(script => script.includes('probe "$cfg" "$snapshot_id"'));
  assert.equal(probes.length, 2);
  for (const probe of probes) {
    assert.ok(probe.includes("r.ready !== true") && probe.includes("r.sourceRead !== true"));
  }
  assert.ok(probes.some(script => !script.includes('"$head"') && !script.includes("headMatches")));
  assert.ok(probes.some(script => script.includes('probe "$cfg" "$snapshot_id" "$head"') &&
    script.includes("r.headMatches !== true")));
});
