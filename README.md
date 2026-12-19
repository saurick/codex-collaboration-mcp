# Codex × ChatGPT

<a id="start"></a>

**ChatGPT 独立评审，Codex 本地复验。**

直接讨论一段文字，或通过只读 MCP 让 ChatGPT 查阅选定的文档、源码和 Git 差异，把问题定位到具体行。

[快速开始](#quick-start) · [评审示例](#review-example) · [接入文件](#files) · [排错](#help) · [集成](#development)

<p align="center">
<picture>
  <source media="(max-width: 640px)" srcset="docs/overview-mobile.svg">
  <img src="docs/overview.svg" alt="Codex 核对授权并提问，ChatGPT 独立找反例、引用证据，Codex 本地复现并复测。只有查文件才需要只读 MCP。">
</picture>
</p>

- **[纯对话](#chat)**　比较方案、改写提示。
- **[文件夹](#folder)**　核对原文和行号。
- **[Git 仓库](#review-example)**　评审改动与提交历史。

<a id="quick-start"></a>

## 快速开始

在支持插件的 Codex 中粘贴下面的请求。纯对话需要可用的 ChatGPT 会话，无需配置 MCP 服务或隧道。

```text
请核对 GitHub 仓库
saurick/codex-collaboration-mcp
的 main 分支完整提交号，
安装或复用同版协作插件并确认已启用。
仅安装插件，不共享文件，不发消息。
```

<details>
<summary>手动安装插件</summary>

在终端查询来源，核对仓库和 `main` 的完整提交号。已有同名市场时先用 `codex plugin marketplace list` 核对来源，同版插件可以直接复用。

```sh
repo=https://github.com/saurick/codex-collaboration-mcp.git
git ls-remote "$repo" refs/heads/main
```

在同一终端替换下面的 `sha`，再执行安装。

```sh
sha='<已核实的 40 位提交号>'
codex plugin marketplace add "$repo" --ref "$sha"
codex plugin add codex-collaboration@collaboration-tools --json
codex plugin list --marketplace collaboration-tools --json
```

确认 `installed` 和 `enabled` 都为 `true`。之后需要共享文件时，保留安装结果中的 `installedPath`。

</details>

<a id="chat"></a>

### 试一次纯对话

确认愿意将下面的示例文字发给 ChatGPT 后，复制给 Codex。

```text
用 $chat-collaboration
请 ChatGPT 改写下面这句话。
“保存失败，请重新操作。”

仅允许发送这段示例和改写要求。
不读文件，不建项目。
发送前先核对目标会话。

请分别写出两种情况下的下一步。
一种是输入已保留，另一种要重新填写。
```

**怎样算完成？** Codex 应读回同一会话的原回复，核实两条提示是否分别说明了“直接重试”和“重新填写”。如果产品实际会清空输入，就不能告诉用户“输入已保留”。

<a id="review-example"></a>

## 代码评审示例

**保存失败后，用户能直接重试吗？** 下面用一段虚构的未暂存改动演示如何找到反例。

<p align="center">
<picture>
  <source media="(max-width: 640px)" srcset="docs/review-mobile.svg">
  <img src="docs/review.svg" alt="示例中 src/save.js 第 42 行在 finally 内执行 form.reset()。请求失败也会清空表单，与保留输入供重试的要求冲突。">
</picture>
</p>

1. **Codex 限定范围。** 只共享获准的 `src` 和 `tests`，记录工作区快照 ID 和完整的 HEAD 提交号，要求分别检查暂存与未暂存改动。
2. **ChatGPT 给出反例。** `src/save.js:42` 的 `form.reset()` 在 `finally` 中。即使 `save()` 抛错，重置仍会执行。只测保存成功会漏掉这个问题。
3. **Codex 本地复验。** 先让请求失败，复现输入丢失。把重置移到保存成功之后，再验证失败时保留原值、重试成功后才清空。改动后用新快照复核。

<details>
<summary>复制 Git 评审请求（先接入文件）</summary>

将范围和版本换成本次已批准的值，确认接收方后再使用。

```text
用 $chat-collaboration 请 ChatGPT
核对保存失败后输入是否保留。

只读 src 和 tests，先核对快照 ID
<本轮快照 ID> 和基线 <完整 HEAD>。
分开查暂存和未暂存改动。

请找反例，注明路径、行号和差异层。
证据不足时，说明缺口和复验方法。
```

</details>

<a id="files"></a>

## 接入文件

插件提供两项 Skill。[协作](plugin/skills/chat-collaboration/SKILL.md)负责会话、发送和读回，[接入](plugin/skills/collaboration-setup/SKILL.md)负责配置与试读。MCP 只提供查询工具，无法代发消息或改写源文件。

<p align="center">
<picture>
  <source media="(max-width: 640px)" srcset="docs/flow-mobile.svg">
  <img src="docs/flow.svg" alt="本机按授权路径生成快照。只读 MCP 从快照读取文件和差异，另按快照基线查询获准的 Git 历史。ChatGPT 经专用隧道发起查询并接收结果。">
</picture>
</p>

普通目录只查快照中的文件。Git 仓库还可查工作区差异，以及从快照基线可追溯的获准提交。

在目标目录打开 Codex，替换示例路径。**先在本机试读，确认范围后再连接。**

<a id="folder"></a>

**普通文件夹**　选择 Git 仓库之外的目录。

```text
用 $collaboration-setup
检查当前普通目录。
只为 notes 生成快照，在本机试读。
列出快照 ID、排除项和试读结果。
先不要连接远端或发消息。
```

连接后可以请 ChatGPT 对照两份说明，引用文件名、行号和原文，标出没写清楚的规则。

**Git 仓库**　工作区快照可能包含未跟踪文件。如果仅获准共享已提交内容，请用隔离的干净副本和专用服务。

```text
用 $collaboration-setup
检查当前 Git 仓库和插件版本。
运行 doctor，只选 src 和 tests。
本机生成工作区快照，用 probe 试读。
给出快照 ID 和完整 HEAD。
列出排除项和试读结果。
先不要连接远端或发消息。
```

<details>
<summary>手动接入命令和环境要求</summary>

文件接入支持 macOS 和 Linux，需要 Node.js 22+、npm、ripgrep、支持 `dir` 的 Gitleaks 和 `lockf` 或 `flock`。Git 模式另需支持 `check-attr --source` 的 Git 和 `diff`。

在同一终端沿用安装插件时核实的 `sha`。替换 `installedPath`，使用来源目录外的新安装路径。已安装时复用同版 CLI，已有配置跳过 `init`。

```sh
umask 077
installedPath='<插件安装输出中的绝对路径>'
base="$HOME/.local/share/codex-collaboration"
mkdir -p "$base"
setup="$installedPath/skills/collaboration-setup/scripts/setup.mjs"
prefix="$base/runtime-$sha"
node "$setup" install "$prefix" "$sha"
cli="$prefix/node_modules/.bin/codex-collaboration-mcp"
"$cli" --version
```

二选一，替换绝对路径和允许读取的相对路径。先确认 `doctor` 返回 `ready=true`，再初始化。

普通目录

```sh
cfg="$base/library.json"
root="$HOME/Documents/library"
"$cli" doctor folder
"$cli" init "$cfg" folder "$root" notes
```

```sh
(
set -eu
receipt=$("$cli" snapshot "$cfg" --for-review)
snapshot_id=$(node -p 'JSON.parse(process.argv[1]).snapshotId' "$receipt")
probe_result=$("$cli" probe "$cfg" "$snapshot_id")
printf '%s\n' "$probe_result"
node -e 'const r=JSON.parse(process.argv[1]); if (r.ready !== true || r.sourceRead !== true) process.exit(1)' "$probe_result"
)
# 需要 ready=true、sourceRead=true
```

Git 仓库

```sh
cfg="$base/app.json"
root="$HOME/projects/app"
"$cli" doctor git
"$cli" init "$cfg" git "$root" src tests
```

```sh
(
set -eu
head=$(GIT_OPTIONAL_LOCKS=0 git -C "$root" rev-parse --verify HEAD)
receipt=$("$cli" snapshot "$cfg" --for-review)
snapshot_id=$(node -p 'JSON.parse(process.argv[1]).snapshotId' "$receipt")
probe_result=$("$cli" probe "$cfg" "$snapshot_id" "$head")
printf '%s\n' "$probe_result"
node -e 'const r=JSON.parse(process.argv[1]); if (r.ready !== true || r.sourceRead !== true || r.headMatches !== true) process.exit(1)' "$probe_result"
)
# 需要 ready=true、sourceRead=true、headMatches=true
```

</details>

<a id="check"></a>

### 如何确认连接成功

1. 在本机核对允许路径与排除项。`probe` 需返回 `ready=true`、`sourceRead=true`，Git 还需 `headMatches=true`。
2. 确认获准的工作区、应用和专用隧道。只给网页使用时，无需向本机 Codex 注册 MCP。
3. 在第一次正式请求中，让 ChatGPT 引用同一快照的一处已知原文，与本机对照。版本或内容不符时暂停评审，先[排查连接](#help)。

<details>
<summary>连接网页或注册本机客户端</summary>

参照[接入步骤](plugin/skills/collaboration-setup/SKILL.md)核对组织、客户端和授权。设置专用的 `tunnel_id`，确认已安装 `tunnel-client`、`curl` 和 `lsof`。准备配置后，通过本机安全入口将密钥保存到状态目录的 `runtime.key`，权限 `0400`。禁止将密钥写入命令行或聊天。

```sh
"$cli" tunnel "$cfg" prepare "$tunnel_id"
```

终端 A 保持运行。

```sh
"$cli" tunnel "$cfg" run
```

终端 B 使用同一组 `cli` 和 `cfg`，检查进程与最近轮询。

```sh
"$cli" tunnel "$cfg" check
```

仅在明确允许本机其他 Codex 会话访问时注册，按项目替换名称。注销时把 `register` 改为 `unregister`。

```sh
node "$setup" register "$prefix" collab-app "$cfg"
```

</details>

<a id="permissions"></a>

## 权限与证据

- **发给谁**　安装插件不会授权外发。每次发送前核对本轮授权或仍有效的项目预授权、接收方和材料。仅限普通 Chat 时，须先确认同一会话 `isWork=false`，无法确认就停发。
- **如何收发**　优先用 Codex 内置会话接口。需要选择模型、上传附件或选择应用时，按授权使用官方网页。送达不明先读回，避免重复发送。
- **查的是哪一版**　同一个 HEAD 可以对应多份未提交改动，需同时核对快照 ID。切换默认快照后，原先固定的版本仍可能可读。
- **能证明什么**　全量评审需 `complete=true` 且四项索引计数一致，才能说明变更索引已覆盖。实际行为还要看同版复现和测试结果。凭据、原始日志和可执行测试计划留在本机。

<a id="snapshots"></a>

<details>
<summary>切换默认快照后，还能查到旧版吗？</summary>

可以。下表用 A、B 代表同一授权范围内的两次工作区快照，C 代表单独生成的提交版。每行承接上一步。

| 操作 | 默认读取 | 可按 ID 读取的固定版本 |
| --- | --- | --- |
| 固定 A | A | A |
| 再固定 B | B | A、B |
| 撤销 A | B | B |
| 另取提交版 C | B | B、C |

下列命令按需单独执行，用实际完整快照 ID 设置 `id_a` 和 `id_b`。撤销固定访问不会清除本机副本，也无法撤回已发内容或停用独立服务。

```sh
# 固定工作区，每次记录返回的 ID
"$cli" snapshot "$cfg" --for-review
# 切换默认版本，不改变固定列表
"$cli" activate "$cfg" "$id_b"
# 确认已不需要旧版后撤销
"$cli" revoke "$cfg" "$id_a"
# 仅 Git 支持另取提交版
"$cli" snapshot "$cfg" --for-review --committed
```

要查看本机快照，选择新的私有文件名。查看器包含路径和摘要，请留在本机。

```sh
"$cli" visualize "$cfg" "$base/view.html"
```

</details>

<a id="help"></a>

## 排错与维护

| 现象 | 先查什么 |
| --- | --- |
| 本机就绪但读不到原文 | 查允许路径和排除项。只有删除补丁时，不能确认原文可读 |
| 快照不匹配 | 比对应用、快照 ID 和 Git 基线。遇到并行写入冲突，保留原版，先读回状态 |
| 网页没有工具 | 核对隧道绑定、最近轮询和应用。工具变更后刷新对应应用 |
| 发送中断 | 回原会话核对正文和附件，只补发确认缺失的内容 |

<details>
<summary>升级、回退和移除</summary>

保留原版本、配置和锁文件，在新目录按完整提交号安装并试读。确认空闲后切换，复核网页与本机。回退前停用新版，确认旧配置仍满足当前授权，恢复后重新试读。

需要自启动时，`"$cli" tunnel "$cfg" service` 只生成服务定义。核对归属后再按授权启用，避免和前台实例同时运行。

移除前停用对应服务、撤销网页授权、注销已注册的本机入口。确认市场与安装没有其他使用者，单独保管私有数据。

```sh
codex plugin remove codex-collaboration@collaboration-tools
# 确认该市场没有其他使用者后再移除
# codex plugin marketplace remove collaboration-tools
```

</details>

<a id="development"></a>

## 开发与集成

接入现有项目时，先用 `repo_snapshot` 核对快照类型、版本和实际可用的工具。按任务选择查询入口。

| 查询入口 | 用途 |
| --- | --- |
| `read_source` | 按行列读取原文。文件夹和 Git 都可用 |
| `read_diff` | 分别查暂存区和工作区的补丁 |
| `read_commit_diff` | 用完整提交号查看历史改动 |
| `verify_change_coverage` | 用变更索引的分页回执核对评审遗漏 |
| `gitlab_ci` | 另行授权并启用 GitLab 后查流水线和作业 |

<details>
<summary>嵌入现有 MCP 服务</summary>

在宿主项目中安装 MCP SDK，核实下列依赖的完整提交号，保留锁文件。

```sh
sha='<已核验的完整提交 SHA>'
npm install --ignore-scripts --save-exact \
  "codex-collaboration-mcp@https://codeload.github.com/saurick/codex-collaboration-mcp/tar.gz/$sha"
npm ci --ignore-scripts
```

下例需要已启用 Git 快照的配置。保存为 `server.mjs`，运行 `node server.mjs /absolute/path/to/repository.json`。

```js
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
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
await server.connect(new StdioServerTransport());
```

扩展只读查询时，在连接前用下列代码替换上面的注册调用。此例只注册基础查询和扩展，未启用历史。所有读取都经过获准快照。

```js
const { register, identifier, repositoryPath, readSource } =
  registerRepositoryTools(server, { selectSnapshot });
register("first_line", "读取首行", "读取一个已获准文件的首行", {
  snapshotId: identifier,
  path: repositoryPath,
}, (snapshot, { path }) => readSource(snapshot, { path, endLine: 1 }));
```

完整导出见 [package.json](package.json)。自行采集时由宿主管理授权、扫描和封存，校验范围与内容后再切换，失败保留旧版。

</details>

<details>
<summary>本机测试回执</summary>

先审核本机测试计划。把计划和全新回执目录放在来源和状态目录之外，计划文件权限为 `0600`。仅当全部输入与环境可核实时启用复用。以下为示例。

```json
{
  "environment": "local-node",
  "reuse": true,
  "checks": [{
    "id": "unit",
    "kind": "node",
    "command": ["node", "--test", "--test-reporter=tap", "tests/example.test.mjs"]
  }],
  "pending": []
}
```

```sh
"$cli" receipt "$cfg" run "$plan" "$new_dir"
"$cli" receipt "$cfg" verify "$plan" "$new_dir"
```

`verify` 只验证回执。代码、环境、计划或日志变化时重新核实。

</details>

<details>
<summary>可选的 GitLab 查询</summary>

GitLab 仅限单独授权的活动 Git 服务。启用 `gitlab` 后，在私有状态目录配置 `gitlab.json` 和只读凭据 `gitlab.token`，均为 `0400`。仅连接核实过的 HTTPS 服务，元数据和作业日志另核权限。

```json
{"origin":"https://gitlab.example.org","projectId":123,"projectPath":"team/repo"}
```

</details>

在仓库根目录运行以下命令。浏览器检查需要将 `DOCS_TEST_ROOT` 指向已安装 Playwright 和 Chromium 的项目根目录。

```sh
npm ci --ignore-scripts
npm test
node scripts/build-guide.mjs --check
node scripts/check-docs.mjs
```

修改[图解源文件](https://github.com/saurick/codex-collaboration-mcp/tree/main/scripts/guide)后运行 `node scripts/build-guide.mjs`。离线阅读可用 Markdown 阅读器打开仓库根目录的 `README.md`，保留 `docs/` 和 `plugin/` 目录。
