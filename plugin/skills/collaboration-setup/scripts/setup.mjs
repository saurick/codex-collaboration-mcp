#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

const metadata = JSON.parse(readFileSync(new URL("../../../plugin.json", import.meta.url)));
const name = "codex-collaboration-mcp";
const cli = (root) => path.join(root, "node_modules", name, "bin", name + ".mjs");
function run(executable, args, cwd, json = false) {
  const child = spawnSync(executable, args, {
    cwd, encoding: "utf8", timeout: 180000, maxBuffer: 4194304,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  if (child.status !== 0) throw new Error(executable + " " + args[0] + " failed. Check installation and permissions locally.");
  return json ? JSON.parse(child.stdout) : undefined;
}

// The plugin may be installed without the server. Only download on explicit request.
function install(root, revision) {
  if (!/^[0-9a-f]{40}$/u.test(revision)) throw new Error("Use a reviewed full GitHub commit SHA.");
  const target = path.join(realpathSync(path.dirname(root)), path.basename(root));
  mkdirSync(target, { mode: 0o700 });
  const source = "https://codeload.github.com/saurick/" + name + "/tar.gz/" + revision;
  run("npm", ["install", "--prefix", target, "--no-audit", "--no-fund", "--ignore-scripts", "--save-exact", name + "@" + source], target);
  const lock = JSON.parse(readFileSync(path.join(target, "package-lock.json")));
  const entry = lock.packages["node_modules/" + name];
  if (entry?.resolved !== source || entry.version !== metadata.version || !entry.integrity?.startsWith("sha512-")) {
    throw new Error("The plugin and package must have matching versions and a pinned source.");
  }
  return { cli: cli(target), version: entry.version, revision, integrity: entry.integrity };
}

function register(root, alias, filename, remove) {
  if (!/^collab-[a-z0-9][a-z0-9_-]{0,47}$/u.test(alias)) throw new Error("Use a unique collab- name.");
  const executable = realpathSync(cli(root));
  const profile = realpathSync(filename);
  const args = [executable, "serve", profile];
  const current = () => run("codex", ["mcp", "list", "--json"], root, true).find((row) => row.name === alias);
  const matches = (row) => row?.transport?.type === "stdio" && row.transport.command === process.execPath
    && isDeepStrictEqual(row.transport.args, args) && !row.transport.env && !row.transport.cwd && !row.transport.env_vars?.length;
  const prior = current();
  if (prior && !matches(prior)) throw new Error("Name is already bound to another configuration. Existing entry preserved.");
  if (remove) {
    if (prior) run("codex", ["mcp", "remove", alias], root);
    if (current()) throw new Error("Unregister could not be verified.");
    return { alias, registered: false };
  }
  const status = run(process.execPath, [executable, "probe", profile], root, true);
  if (!status.ready) throw new Error("Local MCP probe failed.");
  if (!prior) run("codex", ["mcp", "add", alias, "--", process.execPath, ...args], root);
  const actual = current();
  if (!matches(actual) || !actual.enabled) throw new Error("Registration did not match. Inspect this entry locally.");
  return { alias, registered: true, snapshotId: status.snapshotId };
}

try {
  const [action, root, first, second, ...extra] = process.argv.slice(2);
  if (!root || !path.isAbsolute(root) || !first || extra.length) throw new Error("Use install <new-absolute-dir> <SHA> or register|unregister <dir> <collab-name> <profile>.");
  if (action === "install" && !second) console.log(JSON.stringify(install(root, first)));
  else if (["register", "unregister"].includes(action) && second) console.log(JSON.stringify(register(root, first, second, action === "unregister")));
  else throw new Error("Unexpected setup arguments.");
} catch (error) {
  console.error(error.code ? "Check local files and permissions: " + error.code : error.message);
  process.exitCode = 1;
}
