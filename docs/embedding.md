# 在项目服务中复用公共核心

只需要按路径共享一个仓库时，直接用[通用 CLI](installation.md)。项目已经有 MCP 服务、独立的快照审批流程或额外查询工具时，可以把同一套读取逻辑注册到自己的服务里。项目保留原有的服务名、启动方式、连接和权限策略。

## 安装与版本固定

在项目服务的 npm 包目录中安装。下例使用已经核验的完整 Git 提交 SHA，适用于包含公共模块导出的版本。把生成的 `package.json` 和 `package-lock.json` 一起纳入项目。部署机只需取得锁定的依赖，无需另一份源码目录。

```sh
sha='<已核验的完整提交 SHA>'
npm install --ignore-scripts --save-exact \
  "codex-collaboration-mcp@https://codeload.github.com/saurick/codex-collaboration-mcp/tar.gz/$sha"
npm ci --ignore-scripts
```

也可使用[经校验的本地安装包](installation.md#install-cli)做接入验证。示例服务直接依赖 `@modelcontextprotocol/sdk`，应在自己的依赖中声明它。当前公共核心使用 SDK 1.32.2 和 Zod 4.6.7。

## 一个最小的只读服务

按[配置说明](installation.md#repository-config)准备私有配置，先在本机生成快照。将下列代码保存为项目中的 `server.mjs`，让客户端通过 `node server.mjs /absolute/path/to/repository.json` 启动。示例只演示 Git 基础查询与历史，共七个工具。省略 `history` 参数即可只注册快照、搜索、原文和本地差异四个工具。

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

`capture(config)` 供本机管理命令生成并启用通用快照。服务端只负责读取。不要把生成快照、修改授权、执行命令或访问任意文件的函数注册成远程工具。

## 项目扩展

```mermaid
flowchart TB
  P["宿主策略 · 路径 / 凭据 / 审批"] --> M["快照管理器"]
  M --> S["活动版本与评审固定列表"]
  S --> T["只读工具注册"]
  T --> G["基础与历史"]
  T --> V["变更索引与对账"]
  T --> R["可选远端查询"]
  M --> W["本机查看器与回执"]
```

通用 Git CLI 在基础和历史之外调用 `registerReviewTools(api)`。宿主可单独选择模块，保留自己的项目名、许可范围和启动器。

| 入口 | 责任和使用条件 |
| --- | --- |
| `codex-collaboration-mcp` | 加载配置、捕获通用快照、选择快照、查询历史和注册工具 |
| `codex-collaboration-mcp/viewer` | `writeSnapshotView(snapshot, filename, { title, review })` 导出离线 HTML。可选的 `review` 只传获准展示的汇总数据 |
| `codex-collaboration-mcp/files` | 校验私有目录、只读文件、快照清单、相对路径和内容摘要 |
| `codex-collaboration-mcp/capture` | 提供工作区捕获、凭据扫描、封存及读回校验，供使用独立启用流程的宿主调用 |
| `codex-collaboration-mcp/git` | 供本机可信代码读取 Git 对象、属性和记录。命令与参数由宿主构造 |
| `codex-collaboration-mcp/lifecycle` | `createSnapshotManager({ allows, loadSnapshot, scanPolicy })` 返回 capture、activate、revoke。用 `activeSelector(state, loadSnapshot)` 每次核对活动指针与固定列表 |
| `codex-collaboration-mcp/review` | `registerReviewTools(api)` 注册索引、批读和对账。用 `reviewOverview(snapshot)` 给查看器生成摘要 |
| `codex-collaboration-mcp/gitlab` | `loadGitLab(state)` 读取私有设置。注册时传入活动选择器和路径校验，并把实际名称加入 extraTools |
| `codex-collaboration-mcp/receipts` | `createReceiptRecorder` 共用记录和复核。宿主提供计划、候选、环境、快照与测试结果解析器 |
| `codex-collaboration-mcp/tunnel` | 校验本机进程、健康、近期轮询与空闲条件。启动、授权和凭据沿用宿主流程 |

### 绑定快照和额外工具

`snapshotSelector(config, fixedId)` 支持跟随当前版本或固定到一个获准快照。自定义 `selectSnapshot(requestedId)` 时，先按本机授权选择可读版本。请求 ID 只用来定位已批准的版本，不允许直接拼接成读取路径。选择器可返回快照或 Promise。选择失败返回 `SNAPSHOT_UNAVAILABLE`，实际版本与请求不同返回 `SNAPSHOT_MISMATCH`。

额外的只读工具可以用相同的校验。把上例的注册调用替换成下面的代码，放在 `server.connect` 之前。

```js
const { register, identifier, repositoryPath, readSource } =
  registerRepositoryTools(server, { selectSnapshot });
register("first_line", "读取首行", "读取一个已获准文件的首行", {
  snapshotId: identifier,
  path: repositoryPath,
}, (snapshot, { path }) => readSource(snapshot, { path, endLine: 1 }));
```

`register` 校验输入并核对所选快照。处理函数返回普通对象或解析为对象的 Promise。响应的 `snapshotId` 来自实际选择结果。顶层 `error` 会标记为工具错误。批量请求的单项失败保留在对应条目。抛出的异常按 `SNAPSHOT_READ_FAILED` 返回，避免向客户端透传本机诊断。

`registerRepositoryTools` 还接受本机指定的 `ripgrep` 路径和分页起点上限 `maxOffset`。通过 `register` 注册的工具会自动列入 `repo_snapshot.tools`。独立注册的扩展可以将实际名称加入 `extraTools` 数组。它返回的 `range`、`readDiff`、`lineSlice` 和 `reply` 供扩展复用行列、续读和结果格式。

### 独立管理快照

只有项目需要自己管理审批和启用时，才需要下面的底层接口。快照和扫描策略属于本机可信代码。客户端不能传入允许路径、扫描器命令或例外规则。

1. 在仓库外新建独占的私有草稿目录。用 `captureWorktree(repo, stage, { allows })` 捕获源码和两层补丁。`allows(path)` 必须同步明确返回 `true` 才能纳入该路径。返回值包含 `head`、`rows`、`excluded` 和 `verify()`。
2. 用同一组选项调用 `scannerVersion(options)` 和 `scanSnapshot(stage, rows, options)`。扫描会移除命中的整个文件和关联补丁，复扫通过后返回 `withheld` 和 `exemptCount`。将 `withheld.length` 记入 `excluded.secretScan`。默认不豁免命中。项目确有特定误报时，`isExempt(stage, finding)` 只对可独立核实的命中返回 `true`。历史读取用 `historyReader(repo, options)` 传相同规则。
3. 在扫描后重新执行 `verify()`，从剩余的 `rows` 构造清单。用 `sealSnapshot(stage, manifest)` 封存，以返回的摘要命名快照目录。用 `loadSnapshot(root, { allows, scopeId })` 和 `verifyPayload(root, manifest.files)` 核对清单和内容。清单中的 `scopeId` 必须与读取配置一致。通用配置将仓库和允许路径绑定到该摘要。已有独立授权规则且清单无此字段的宿主必须逐项核对路径，不能混用两类快照。
4. 校验通过后，按项目的并发控制和审批流程原子启用。失败时保留原版本，清理本次未发布的草稿。扫描规则或授权变化后重新验证，避免沿用旧条件下的扫描结果。

使用 `/files` 导出的 `patchPath(layer, file, entry)` 定位补丁。文件与目录冲突时，删除项的 `separateRemoval` 指示独立存储。未带标记的既有清单仍指向原位置。自定义扫描例外应按实际存储路径严审。涉及导出范围的属性冲突由公共 Git 读取层统一拒绝。

## 升级与回退

升级时更新完整 SHA，检查锁文件中的下载地址和完整性摘要。在干净目录安装，确认默认工具清单、项目扩展、受限路径、两层补丁、历史、固定版本和查看器行为。再按项目自己的流程切换服务。需要回退时，恢复上一组依赖声明和锁文件，重新安装并验证原版本。若共享范围有变化，先确认旧版本仍符合当前授权。
