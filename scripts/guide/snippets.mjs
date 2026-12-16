// 示例嵌入单文件指南。复制和屏幕预览共用同一份文本。
export const snippets = {
  "task-chat": `核实 https://github.com/saurick/codex-collaboration-mcp 的完整提交号，安装或复用同版插件。
用 $chat-collaboration 请 ChatGPT 指出这段文字最易误解的一步并改写。只发我提供的文字，不读文件、不建项目。`,

  "task-folder": `核实 https://github.com/saurick/codex-collaboration-mcp 的完整提交号，安装或复用同版插件。
用 $collaboration-setup 只共享指定普通目录下的 notes。按快照 ID 静默试读并核对应用。
用 $chat-collaboration 请 ChatGPT 核对说明中的日期，附快照 ID、路径和行号。`,

  "task-git": `核实 https://github.com/saurick/codex-collaboration-mcp 的完整提交号，安装或复用同版插件。
用 $collaboration-setup 只共享当前仓库的 src 和 tests。核对应用，按快照 ID 与 HEAD 静默试读。
本地测试通过后，用 $chat-collaboration 请 ChatGPT 评审未提交改动，区分暂存和工作区并注明证据位置。`,

  "source": `repo=https://github.com/saurick/codex-collaboration-mcp.git
git ls-remote "$repo" refs/heads/main`,

  "plugin": `sha='<已核实的 40 位提交号>'
codex plugin marketplace add "$repo" --ref "$sha"
codex plugin add codex-collaboration@collaboration-tools --json
codex plugin list --marketplace collaboration-tools --json`,

  "cli": `umask 077
installedPath='<插件安装输出中的绝对路径>'
base="$HOME/.local/share/codex-collaboration"
mkdir -p "$base"
setup="$installedPath/skills/collaboration-setup/scripts/setup.mjs"
prefix="$base/runtime-$sha"
node "$setup" install "$prefix" "$sha"
cli="$prefix/node_modules/.bin/codex-collaboration-mcp"
"$cli" --version`,

  "init-folder": `cfg="$base/library.json"
root="$HOME/Documents/library"
"$cli" doctor folder
"$cli" init "$cfg" folder "$root" notes`,

  "init-git": `cfg="$base/app.json"
root="$HOME/projects/app"
"$cli" doctor git
"$cli" init "$cfg" git "$root" src tests`,

  "probe-folder": `(
set -eu
receipt=$("$cli" snapshot "$cfg" --for-review)
snapshot_id=$(node -p 'JSON.parse(process.argv[1]).snapshotId' "$receipt")
probe_result=$("$cli" probe "$cfg" "$snapshot_id")
printf '%s\\n' "$probe_result"
node -e 'const r=JSON.parse(process.argv[1]); if (r.ready !== true || r.sourceRead !== true) process.exit(1)' "$probe_result"
)
# 需要 ready=true、sourceRead=true`,

  "probe-git": `(
set -eu
head=$(GIT_OPTIONAL_LOCKS=0 git -C "$root" rev-parse --verify HEAD)
receipt=$("$cli" snapshot "$cfg" --for-review)
snapshot_id=$(node -p 'JSON.parse(process.argv[1]).snapshotId' "$receipt")
probe_result=$("$cli" probe "$cfg" "$snapshot_id" "$head")
printf '%s\\n' "$probe_result"
node -e 'const r=JSON.parse(process.argv[1]); if (r.ready !== true || r.sourceRead !== true || r.headMatches !== true) process.exit(1)' "$probe_result"
)
# 需要 ready=true、sourceRead=true、headMatches=true`,

  "viewer": `"$cli" visualize "$cfg" "$base/view.html"`,

  "register": `node "$setup" register "$prefix" collab-app "$cfg"`,

  "prepare": `"$cli" tunnel "$cfg" prepare "$tunnel_id"`,

  "tunnel-run": `"$cli" tunnel "$cfg" run`,

  "tunnel-check": `"$cli" tunnel "$cfg" check`,

  "service-mac": `launchctl bootstrap "gui/$(id -u)" "$target"
# 停用时单独执行
# launchctl bootout "gui/$(id -u)" "$target"`,

  "service-linux": `systemctl --user link "$file"
systemctl --user daemon-reload
systemctl --user enable --now "$(basename "$file")"
# 停用时单独执行
# systemctl --user disable --now "$(basename "$file")"`,

  "gitlab": `{"origin":"https://gitlab.example.org","projectId":123,"projectPath":"team/repo"}`,

  "remove": `codex plugin remove codex-collaboration@collaboration-tools
# 确认该市场没有其他使用者后再移除
# codex plugin marketplace remove collaboration-tools`,

  "brief-git": `请帮我核对保存失败后，已填内容会不会丢。

只读 src 和 tests。快照 ID 为 <本轮快照 ID>，基线为 <完整 HEAD>。
先核对版本，再检查保存失败分支和相关测试，区分暂存与未暂存改动。

请给出路径、行号和差异层。通过标准是失败后保留输入，修正后可重试。
请尝试找出反例，逐项判定通过、不通过或证据不足，注明缺口和复验方法。`,

  "brief-folder": `请核对操作说明里的保存失败处理是否前后一致。

只读 notes 下获准的文件，快照 ID 为 <本轮快照 ID>。

请引用两处原文及其路径和行号，区分明确写出的规则和还没说明的行为。`,

  "brief-chat": `请帮我改写“保存失败，请重新操作”这句提示。

只讨论这句话，不读取文件。

请给出两个版本。一个用于输入已保留，另一个用于需要重新填写。
每个版本都要告诉用户下一步怎么做。`,

  "plan": `{
  "environment": "local-node",
  "reuse": true,
  "checks": [{
    "id": "unit",
    "kind": "node",
    "command": ["node", "--test", "--test-reporter=tap", "tests/example.test.mjs"]
  }],
  "pending": []
}`,

  "receipt": `"$cli" receipt "$cfg" run "$plan" "$new_dir"
"$cli" receipt "$cfg" verify "$plan" "$new_dir"`,

  "pin": `sha='<已核验的完整提交 SHA>'
npm install --ignore-scripts --save-exact \\
  "codex-collaboration-mcp@https://codeload.github.com/saurick/codex-collaboration-mcp/tar.gz/$sha"
npm ci --ignore-scripts`,

  "server": `import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  historyReader, loadConfig, registerRepositoryTools, snapshotSelector,
} from "codex-collaboration-mcp";

const config = loadConfig(process.argv[2]);
if (config.mode !== "git") throw new Error("This example requires Git.");
const selectSnapshot = snapshotSelector(config);
selectSnapshot();
const server = new McpServer({ name: "project-source", version: "1.0.0" });
registerRepositoryTools(server, {
  selectSnapshot,
  history: historyReader(config.repositoryRoot),
});
await server.connect(new StdioServerTransport());`,

  "archive": `archive="$(npm pack --ignore-scripts --silent)"
shasum -a 256 "$archive" > "$archive.sha256"
shasum -a 256 -c "$archive.sha256"`,

  "extension": `const { register, identifier, repositoryPath, readSource } =
  registerRepositoryTools(server, { selectSnapshot });
register("first_line", "读取首行", "读取一个已获准文件的首行", {
  snapshotId: identifier,
  path: repositoryPath,
}, (snapshot, { path }) => readSource(snapshot, { path, endLine: 1 }));`,
};
