# Codex Collaboration MCP

给支持 MCP 的客户端按需读取一个已授权 Git 仓库的源码、未提交 diff 和提交历史。适合让普通网页 Chat 或本地客户端核对版本与改动。使用者安装同一工具，再用自己的 checkout、读取路径和连接。

[安装 CLI 与接入普通网页 Chat](docs/installation.md) · [协作与证据核对](docs/collaboration.md)

生成快照后，可以打开 [HTML 快照查看器](docs/installation.md#snapshot-viewer)，按目录、文件路径和差异层查看变更，再复制指定版本的只读查询参数。

| 要查什么 | MCP 工具 |
| --- | --- |
| 快照版本、文件列表、工作区改动 | `repo_snapshot` |
| 文本定位和原文 | `search_source`、`read_source` |
| 暂存与未暂存补丁 | `read_diff`，选 `staged` 或 `working` |
| 快照基线的历史提交、补丁和文件原文 | `list_commits`、`read_commit_diff`、`read_commit_source` |

## 使用流程

1. 安装 CLI。为一个 Git checkout 配置专用私有目录和获准路径。
2. 本机运行 `snapshot`。核对输出的快照 ID、HEAD 和排除计数。
3. 在客户端连接 `serve`，先取快照版本，再按文件、补丁层或完整提交 SHA 读证据。
4. 需要审查更新的工作区时，本机重新生成快照。固定快照可以用来复核同一轮证据。

## 开发验证

```sh
npm ci --ignore-scripts
npm test
npm pack --dry-run --ignore-scripts
```

测试使用临时合成 Git 仓库和官方 SDK 的 stdio 客户端，覆盖读码、diff、历史、读取范围和快照完整性。安装包包含运行所需源码、CLI 和安装说明。
