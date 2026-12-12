# Codex Collaboration MCP

让支持 MCP 的客户端按需查阅一个 Git 仓库的获准源码、未提交差异和本地提交历史。你在本机准备快照，客户端用同一个 `snapshotId` 搜索和读取证据。所有 MCP 工具只读。

| 你的目标 | 从这里开始 |
| --- | --- |
| 给本地客户端或网页 Chat 接入一个仓库 | [安装 CLI 和设置允许读取的路径](docs/installation.md) |
| 用浏览器看改动分布、复制查询参数 | [导出离线快照查看器](docs/installation.md#snapshot-viewer) |
| 让另一位评审者核对同一份代码 | [协作与证据核对](docs/collaboration.md) |
| 自己维护 MCP 服务，复用读码能力 | [嵌入公共核心、接入项目工具与升级](docs/embedding.md) |

## 快速开始

需要 Node.js 22+、npm、Git、ripgrep、diff 和 Gitleaks。使用有提交记录的完整 Git 工作区。在本工具源码根目录安装依赖。

```sh
npm ci --ignore-scripts
node bin/codex-collaboration-mcp.mjs --help
```

在目标仓库外按[配置示例](docs/installation.md#repository-config)准备私有配置和状态目录。用配置中的 `allowPaths` 明确选择可共享的相对路径。每个仓库单独配置。

```sh
config=/absolute/path/to/repository.json
node bin/codex-collaboration-mcp.mjs snapshot "$config"
node bin/codex-collaboration-mcp.mjs visualize "$config" ./snapshot-view.html
```

核对输出中的 `snapshotId`、`head` 和排除计数。查看器使用新文件名，离线打开即可。将下面的命令和参数填入客户端的 stdio 配置，路径都用绝对路径。客户端负责启动进程。

```sh
node /absolute/path/to/bin/codex-collaboration-mcp.mjs serve /absolute/path/to/repository.json
```

连接后先调用 `repo_snapshot`，核对快照类型、采集时间、工具清单和基线。可以传完整的 `expectedHead` 核对基线，未提交内容还需对照本次采集的快照 ID。工作区有变化时重新执行 `snapshot`。需要复核旧版本时，可在 `serve` 的最后指定完整快照 ID。

## 可以查什么

| 工具 | 读到的内容 |
| --- | --- |
| `repo_snapshot` | 快照 ID、基线提交、按路径分页的源码清单或本地变更 |
| `search_source`、`read_source` | 区分大小写的字面量搜索、按行列读取文件 |
| `read_diff` | `staged` 对比 HEAD 和暂存区，`working` 对比暂存区和工作区，含获准的未跟踪文件 |
| `list_commits` | 从快照基线可达且能核实有获准改动的本地提交 |
| `read_commit_diff`、`read_commit_source` | 指定完整提交 SHA 的改动清单、逐文件补丁和提交时的原文 |

例如，拿到快照 ID 后，可以用下面的参数调用 `read_diff`。

```json
{
  "snapshotId": "<替换为本轮完整快照 ID>",
  "path": "src/main.js",
  "layer": "working"
}
```

## 共享边界

- 快照保存获准文本和补丁的完整副本。请将状态目录留在本机私有位置，分享前核对路径。凭据扫描不能替代对资料范围的审查。
- 读取同时受允许路径、Git 的 `export-ignore`、文件类型、大小和扫描规则限制。历史查询还需要本地 Git 对象。具体限制见[读取规则和故障处理](docs/installation.md#limits)。
- CLI 与项目服务共用一套读取实现。项目自己的路径规则、评审回执、远端查询和连接凭据由项目维护。通用 CLI 只注册上表中的七个工具。

## 开发验证

在源码根目录运行。测试在临时合成仓库中用官方 SDK 检查 stdio 服务和嵌入方式，不依赖其他项目、真实数据或远端账号。

```sh
npm ci --ignore-scripts
npm test
npm pack --dry-run --ignore-scripts
```

打包时包含 CLI、公共模块、查看器、说明和依赖锁文件。安装与分发命令见[安装指南](docs/installation.md#install-cli)。
