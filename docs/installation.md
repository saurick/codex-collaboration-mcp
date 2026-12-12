# 安装与接入

只读 MCP 把一个明确选中的 Git 仓库及获准路径整理成快照。每次查询返回快照版本，未提交差异分暂存区和工作区，提交历史锁定在快照基线 HEAD。快照由本机命令行准备。

## 系统要求

- macOS 或 Linux，Node.js 22 及以上，安装 npm。
- 支持 `git check-attr --source` 的 Git。使用有提交的完整非裸工作区。
- PATH 中可用的 `diff`、`rg`（ripgrep）、`gitleaks`（支持 `gitleaks dir`）。Git、扫描器和客户端都从自己信任的发行渠道安装。

<a id="install-cli"></a>

## 1. 安装 CLI

在下载的源码仓库内运行以下命令。依赖由 `npm-shrinkwrap.json` 固定，`npm pack` 生成包含同一份锁文件的安装包。

```sh
npm ci --ignore-scripts
npm test
archive="$(npm pack --ignore-scripts --silent)"
shasum -a 256 "$archive" > "$archive.sha256"
```

分发时提供压缩包和校验文件。将两者放在同一目录，按实际文件名设置 `archive`。从可信来源核对摘要，校验成功后再安装。Linux 也可用 `sha256sum -c`。

```sh
archive=codex-collaboration-mcp-1.2.0.tgz
shasum -a 256 -c "$archive.sha256"
mcp_install="$HOME/.local/share/codex-repository-mcp"
npm install --ignore-scripts --prefix "$mcp_install" "./$archive"
mcp_cli="$mcp_install/node_modules/.bin/codex-collaboration-mcp"
"$mcp_cli" --help
```

也可从源码直接运行 `node bin/codex-collaboration-mcp.mjs`。已有项目服务可以[按固定版本安装公共核心](embedding.md)。压缩包适合分发 CLI，配置、连接凭据和快照由使用者自行准备。

<a id="repository-config"></a>

## 2. 配置一个仓库及可读范围

在 checkout 外准备一个私有配置和专用状态目录。每个仓库使用自己的配置和状态。将以下绝对路径改成自己的路径，并保存为 `repository.json`。配置的权限用 `chmod 600 repository.json` 设置，状态目录用 `mkdir -m 700` 创建。

```json
{
  "repositoryRoot": "/absolute/path/to/your-checkout",
  "stateDirectory": "/absolute/path/to/private-repository-state",
  "allowPaths": ["README.md", "src", "tests"]
}
```

`allowPaths` 使用仓库相对的文件或目录，目录包含其子路径。选择确实允许客户端读取的内容。可读范围还受 `.gitattributes` 的 `export-ignore`、常见本机敏感路径及凭据扫描约束。

## 3. 生成快照并接入客户端

```sh
mcp_config=/absolute/path/to/repository.json
"$mcp_cli" snapshot "$mcp_config"
```

`snapshot` 成功后打印 `snapshotId`、HEAD、差异及排除计数。内容一致时沿用现有快照 ID。`serve` 是 stdio MCP 服务，通常由客户端启动，标准输出承载协议消息。

- **本地支持 stdio 的客户端**。将实际 CLI 绝对路径作为命令，传参 `serve /absolute/path/to/repository.json`。可多传一个快照 ID，让该服务进程固定到所选版本。
- **普通网页 Chat**。在自己的账号或工作区通过 Secure MCP Tunnel 接入 stdio 服务。隧道使用同一命令和参数，进程的 PATH 应包含 Node.js、Git、`diff`、`rg` 和 `gitleaks`。在 ChatGPT 插件页添加自定义 MCP 服务器，连接方式选 Tunnel 并选择对应隧道。添加完成后，在普通 Chat 的应用选择器选中该插件，用 `repo_snapshot` 的 ID 和 HEAD 核对当前版本。[OpenAI Secure MCP Tunnel 接入指南](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels#connect-from-chatgpt)

要让一轮评审沿用同一份快照，使用 `snapshot` 返回的完整 ID。例如用下列命令提取本机回执里的 ID，再启动固定版服务。

```sh
mcp_receipt=$("$mcp_cli" snapshot "$mcp_config")
mcp_snapshot_id=$(printf '%s\n' "$mcp_receipt" | node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(0, "utf8")).snapshotId)')
"$mcp_cli" serve "$mcp_config" "$mcp_snapshot_id"
```

通过客户端启动固定版时，在配置文件路径后追加完整 ID，参数数组为 `["serve", "/absolute/path/to/repository.json", "<完整 snapshotId>"]`。

本地代码变化后，由操作者重新执行 `snapshot`。默认服务后续读取新启用版本。旧请求里的快照 ID 与已启用版本不符时返回版本不匹配。调整 `allowPaths` 时，先停掉旧服务，准备新快照，再启动服务载入新配置。

<a id="snapshot-viewer"></a>

### 在浏览器查看快照

在配置同一份仓库的终端里运行 `visualize`，然后用浏览器打开生成的 HTML。省略最后的快照 ID 时读取当前启用快照。指定 ID 时固定到同一读取范围下的快照。

```sh
"$mcp_cli" visualize "$mcp_config" ./snapshot-view.html
```

顶部显示带时区的采集时间、基线提交、快照 ID 和变更构成。构成条形按仅暂存、两层均有、仅工作区三个互斥分组计数。展开目录后可结合差异层、路径搜索和页码定位文件。切换视图时仍匹配的文件继续选中，选中文件可复制同一快照的 `read_diff` 或 `read_source` 查询参数。页面生成时固定数据，离线打开可用。

剪贴板不可用时，页面选中查询文本并在旁边提示手动复制。筛选无结果会清空文件和查询。导出文件使用当前用户可读写的权限，并要求使用新文件名。它包含获准相对路径、状态和校验信息。分享前按项目的取证授权核对范围。

## 4. 实际核对一次

先用一个自己创建的合成 Git 仓库。让普通 Chat 原样回报实际工具返回的基线 HEAD、原文标记、两层 diff 和历史版本，再和本地 Git 对照。

| 要核对 | 使用工具 | 对照 |
| --- | --- | --- |
| 当前源码 | `repo_snapshot` → `read_source` | 本地获准文件原文和 SHA-256 |
| 两层本地变更 | `read_diff` 分别指定 `staged`、`working` | `git diff --cached -- 路径` 和 `git diff -- 路径`。工作区也包含获准且未忽略的新文件 |
| 已提交版本 | `list_commits` → `read_commit_diff`、`read_commit_source` | 同一个完整提交 SHA 的本地 Git 补丁和文件原文 |
| 共享范围 | 请求一个未列入 `allowPaths` 的路径 | 返回不可读取 |

<a id="limits"></a>

## 读取规则和故障处理

- 共享对象是获准的常规 UTF-8 文件。排除隐藏路径、凭据目录与常见密钥文件、链接、二进制和超限文件。单文件上限 8 MiB，单补丁上限 20 MiB，单快照文本总量上限 160 MiB。凭据扫描命中的文件及关联补丁会一起排除。
- 源码和工作区补丁使用原始文件字节。Git 的重命名表现为删除和新增，合并提交以第一父提交为基线，根提交以空树为基线。历史只返回从快照 HEAD 可达、路径和内容均获准的资料。
- 成功的原文和逐文件差异结果带有整个文件或补丁的 `sha256`。截断时各段沿用同一个摘要。工具级错误带有 `isError` 和错误码，批读时逐项检查 `error`。
- 首次 `repo_snapshot` 返回 `snapshotKind`、`capturedAt` 和 `tools`。传完整 `expectedHead` 时由 `headMatches` 核对基线，省略时值为 null。相同 HEAD 仍可能对应不同的工作区；快照 ID 以本轮本机回执为准。
- 正文用 `nextStartLine` 和 `nextStartColumn` 续读。搜索结果、提交和补丁清单返回 `nextCursor` 时，在同一快照沿用原条件，把该值传作 `cursor`。历史每次最多检查每笔提交的 16 个候选路径，可返回空页和续查游标。读取提交原文若返回 `pendingVisibility`，先用该游标确认可读性，再按行列续读。游标只在本服务进程有效，失效后从第一页重新查询。
- 影响获准路径的 Git 属性规则有冲突时，先解决冲突再采集。文件和同名目录互换时，删除与新增各自保留补丁。
- 快照准备失败时，原启用版本可继续读。检查私有配置、目录权限、Git 版本和扫描器。遇到 Git 或工作文件正在修改，等写入完成后重试。若捕获进程中断，确认该状态目录没有捕获进程后再清除空的 `.capture-lock` 并重试。
- 快照目录包含获准文件的完整私有副本。按需要在本机保留固定版本。清理旧版本前先确认当前和固定会话使用的快照 ID。
