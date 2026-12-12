import assert from "node:assert/strict";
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
