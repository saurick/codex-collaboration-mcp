import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

export function gitIn(repositoryRoot, args) {
  return execFileSync("git", [
    "-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", "-c", "diff.autoRefreshIndex=false", ...args,
  ], {
    cwd: repositoryRoot, encoding: "utf8",
    env: { PATH: process.env.PATH, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  }).trim();
}

export function buildFixture(temporaryRoot) {
  const root = realpathSync(temporaryRoot);
  const repositoryRoot = path.join(root, "repo");
  const stateDirectory = path.join(root, "state");
  mkdirSync(repositoryRoot, { mode: 0o700 });
  mkdirSync(stateDirectory, { mode: 0o700 });

  const configPath = path.join(root, "config.json");
  const configure = (allowPaths) => writeFileSync(configPath, JSON.stringify({
    repositoryRoot, stateDirectory, allowPaths,
  }), { mode: 0o600 });
  const git = (args) => gitIn(repositoryRoot, args);
  const write = (file, text) => {
    const filename = path.join(repositoryRoot, file);
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename, text);
  };
  const marker = "Cedar-" + randomBytes(6).toString("hex");
  const code = (limit) => "export const limit = " + limit + ";\nexport const marker = \"" + marker + "\";\n";
  const file = "src/limits.js";

  configure(["src"]);
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.name", "Repository MCP Fixture"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  write(".gitattributes", "src/exported-out export-ignore\n");
  write(".gitignore", "src/ignored.txt\n");
  write("unshared/note.txt", "Unshared commit material\n");
  write("src/exported-out/note.txt", "Export-excluded material\n");
  write(file, code(11));
  git(["add", "."]);
  git(["commit", "-qm", "Add fixture limits"]);
  const first = git(["rev-parse", "HEAD"]);
  write(file, code(17));
  git(["add", file]);
  git(["commit", "-qm", "Raise the fixture limit"]);
  const head = git(["rev-parse", "HEAD"]);

  write(file, code(23));
  git(["add", file]);
  write(file, code(29));
  write("src/note.txt", "Only in the working tree\n");
  write("src/ignored.txt", "Intentionally ignored\n");
  write("src/secret-scan.txt", "password = \"" + "ghp_" + "Ab0cD1eF2gH3iJ4kL5mN6oP7qR8sT9uV0wX1" + "\"\n");
  write("src/long.txt", "你🚀".repeat(1250) + "\nend\n");
  symlinkSync(path.join(repositoryRoot, "unshared/note.txt"), path.join(repositoryRoot, "src/symlink.txt"));

  return { root, repositoryRoot, stateDirectory, configPath, configure, git, write, marker, code, file, first, head };
}

export function removeFixture(root) {
  function unlock(directory) {
    chmodSync(directory, 0o700);
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) unlock(path.join(directory, entry.name));
    }
  }
  unlock(root);
  rmSync(root, { recursive: true });
}
