# 从安装到第一次只读协作

[只讨论文字](../README.md#start) · [安装 CLI](#install-cli) · [限定路径](#repository-config) · [切换版本](#snapshots) · [网页连接](#tunnel) · [升级与卸载](#upgrade) · [排错](#limits)

打开 [离线交互指南](guide.html) 可切换场景。**只讨论文字**时装好插件即可。下面的文件步骤分别在使用者自己的机器上执行。

```mermaid
flowchart TB
  A["已授权的材料"] --> B{"需要本机文件？"}
  B -->|不需要| S["只使用 Chat Collaboration"]
  B -->|普通目录| F["folder · 3 个工具"]
  B -->|完整仓库| G["git · 10 个工具"]
  F --> C["选择范围 · 生成快照 · 试读"]
  G --> C
  C --> L["本机客户端 · stdio"]
  C --> T["专用隧道 · 网页应用"]
  T --> W["网页 Chat 实际查证"]
  S --> Q["在普通 Chat 讨论文字"]
```

<a id="install-cli"></a>

## 1　按完整版本安装

需要 macOS 或 Linux、Node.js 22+ 和 npm。文件模式还需 PATH 中的 ripgrep、支持 `gitleaks dir` 的 Gitleaks，以及系统 `lockf` 或 `flock`。Git 模式另需 `diff` 和支持 `git check-attr --source` 的 Git。先从可信渠道核实发行物和完整提交号。

按[主页](../README.md#start)安装插件。让 Codex 用 `$collaboration-setup` 代办，或从 `codex plugin add ... --json` 输出的 `installedPath` 定位脚本。在来源目录外选择新安装位置，使用已核验的同一完整 SHA。

```sh
umask 077
base="$HOME/.local/share/codex-collaboration"
mkdir -p "$base"
setup="$installedPath/skills/collaboration-setup/scripts/setup.mjs"
prefix="$base/runtime-$sha"
node "$setup" install "$prefix" "$sha"
cli="$prefix/node_modules/.bin/codex-collaboration-mcp"
"$cli" --version
```

安装脚本下载该提交的 GitHub 归档，禁用 npm 安装脚本并核对来源、版本和锁文件完整性字段。同名目录已存在时保留原件。保留 `package-lock.json`，复装可用 `npm ci --ignore-scripts --prefix "$prefix"`。

**源码与离线交付。** 已拿到源码可在仓库根执行 `npm ci --ignore-scripts`，设置 `cli="$PWD/bin/codex-collaboration-mcp.mjs"`。本地插件源用 `codex plugin marketplace add "$PWD"` 再按主页安装。打包时用下面的命令，接收人从可信渠道核对 SHA-256 后用 `npm install --ignore-scripts --prefix "$prefix" "./$archive"` 安装到新目录。tgz 含锁文件、插件、离线文档和运行代码，依赖仍需联网或预热 npm 缓存。不要分发私人配置与状态。

```sh
archive="$(npm pack --ignore-scripts --silent)"
shasum -a 256 "$archive" > "$archive.sha256"
shasum -a 256 -c "$archive.sha256"
```

<a id="repository-config"></a>

## 2　每个项目各有一份配置

以下是两个独立示例，替换成自己的绝对路径和允许读取的相对路径。`init` 只运行一次，配置文件为 0600，旁边的 `.state` 目录为 0700。源、配置与状态要分开。不要共用状态或把父目录整体授权。

```sh
cfg="$base/library.json"
"$cli" doctor folder
"$cli" init "$cfg" folder "$HOME/Documents/library" notes overview.md
```

```sh
cfg="$base/app.json"
root="$HOME/projects/app"
"$cli" doctor git
"$cli" init "$cfg" git "$root" src tests README.md
```

| 每个独立目标 | 输入 | 约束 |
| --- | --- | --- |
| 普通目录 | 明确的文件或子目录 | 不可位于 Git 工作区内，遇到嵌套仓库停止。没有提交、补丁或 Git 忽略语义 |
| Git 仓库 | 有提交的完整非裸工作区根 | 按 `allowPaths` 和导出属性等筛选，保留未跟踪的合规文件。可检索符合规则的提交历史 |
| 私有状态 | `cfg` 对应的 `stateDirectory` | 保存内容、启用指针和固定列表。首次采集绑定配置文件、来源和模式。授权范围变化重新采集 |

旧版未声明 `mode` 的 Git 配置仍按 Git 处理。手工配置使用绝对 `repositoryRoot`、`stateDirectory`、非空的相对路径数组 `allowPaths`。手工创建的状态目录归当前账号并设 0700。授权收窄或更换项目时先停止旧服务并撤掉旧访问，再用新配置、新状态和独立连接，避免旧进程继续按启动时的规则读取。

<a id="snapshots"></a>

## 3　生成快照，先在本机验证

```sh
(
set -eu
receipt=$("$cli" snapshot "$cfg" --for-review)
snapshot_id=$(node -p 'JSON.parse(process.argv[1]).snapshotId' "$receipt")
mode=$(node -p 'JSON.parse(process.argv[1]).snapshotKind' "$receipt")
if [ "$mode" = worktree ]; then
  head=$(GIT_OPTIONAL_LOCKS=0 git -C "$root" rev-parse --verify HEAD)
  "$cli" probe "$cfg" "$snapshot_id" "$head"
else
  "$cli" probe "$cfg" "$snapshot_id"
fi
)
```

核对 `snapshotId`、`snapshotKind`、`head`、`excluded` 和文件清单。上例按回执类型选择试读方式。文件评审同时要求 `ready=true` 和 `sourceRead=true`。Git 还要 `headMatches=true`。没有可试读的原文时不能宣称文件取证成功。`probe` 启动独立 stdio 子进程核对只读声明、实际工具清单、快照和首个可读文件的摘要，不发 Chat 消息。

| 本机操作 | 默认读取版本 | 显式传入 ID |
| --- | --- | --- |
| `snapshot "$cfg"` | 通过验证后启用当前输入 | 不自动保留上一版的远端读取权 |
| `snapshot "$cfg" --for-review` | 启用当前输入 | 固定本次和同范围上一版，便于续评 |
| `snapshot "$cfg" --for-review --committed` | 维持原工作区版 | Git 专用，固定 HEAD 树，返回 `pinned` |
| `activate "$cfg" "$id"` | 启用已核实的非 committed 版本 | 先核对授权与内容，再切换 |
| `revoke "$cfg" "$id"` | 保持当前版本 | 从活动服务的评审列表撤销非当前 ID。再次撤销返回 `not-pinned` |

`conflict` 退出码 2。发生竞争时先读回当前版本和固定结果。撤销不删除本机副本，不影响以 `serve "$cfg" "$id"` 独立启动的固定服务，也无法收回已传出的材料。仅获准共享提交时，使用隔离的干净检出和专用连接，避免同一活动服务仍可见工作区或旧固定版本。

<a id="snapshot-viewer"></a>

### 打开快照查看器

```sh
"$cli" visualize "$cfg" "$base/view.html"
```

使用新文件名，指定版本时在末尾追加完整 ID。用浏览器打开 HTML，按目录筛选、选择文件、复制精确的查询参数。Git 工作区另有差异层和评审索引。查看器不嵌入正文，但含路径和摘要，仍按私有文件管理。

### 接入本机客户端

客户端以 `node` 和参数 `/完整路径/bin/codex-collaboration-mcp.mjs serve /完整路径/app.json` 启动 stdio。只有明确同意向当前 Codex 配置下的会话提供该来源时，才使用下列可选注册命令。它先试读、检查同名冲突，再写入并读回。仅需网页协作时跳过。

```sh
node "$setup" register "$prefix" collab-app "$cfg"
```

<a id="tunnel"></a>

## 4　接入网页 Chat

```mermaid
flowchart LR
  subgraph local["本机 · 每个项目独立"]
    A["只读快照"] --> B["stdio 服务"]
    B <--> C["tunnel-client"]
  end
  C <-->|出站隧道| D["已授权的网页应用"]
  D <--> E["目标 Chat"]
```

1. 按 [OpenAI 隧道指南](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) 核实组织、工作区、权限和已有隧道。安装受信任的 `tunnel-client`，确保能从 PATH 找到。每个绑定使用专用隧道 ID。不要让两个项目争用同一隧道。
2. `tunnel_id` 使用已核对的 ID。执行 `prepare` 仅生成私有配置，核对命令、通道 `main` 及目标配置。通过本机安全入口把受限运行密钥保存到 `stateDirectory/runtime.key`，权限 0400，仅当前用户可读。不要将密钥放进聊天、命令行、Git 或环境配置示例。已有钥匙串启动器的项目沿用原机制。
3. `run` 在前台校验配置并运行。另开终端执行 `check`。需要系统 curl 和 lsof。确认 PID、回环监听端口、子进程和最近轮询，`idle` 表示当前是否空闲。
4. 在目标工作区的 ChatGPT 应用设置里，按权限连接同一隧道与应用，工具清单有变化时刷新。选中该应用，请 Chat 在第一条正式请求中读取快照和一处已知原文。对照实际 ID、路径和摘要。只有这一步能证明网页真的读到了材料。

```sh
"$cli" tunnel "$cfg" prepare "$tunnel_id"
"$cli" tunnel "$cfg" run
# 另一个已设置 cli 和 cfg 的终端
"$cli" tunnel "$cfg" check
```

### 可选的用户级自启动

`"$cli" tunnel "$cfg" service` 只在私有状态目录生成定义。先核对输出中的 `file`，在空闲时用 Ctrl+C 停止前台实例。按授权选一个平台，用实际绝对路径设置 `file`，目标同名文件或服务已存在时先核对归属。启动后再执行 `check`。避免把两个服务同时指向同一配置。

| 平台 | 安装并启动 | 停用 |
| --- | --- | --- |
| macOS | 复制到 `~/Library/LaunchAgents/`，用 `launchctl bootstrap "gui/$(id -u)" "$target"`，`target` 为复制后的 plist 绝对路径 | `launchctl bootout "gui/$(id -u)" "$target"`，核实停止后移走该定义 |
| Linux | `systemctl --user link "$file"`，再 `systemctl --user daemon-reload` 和 `systemctl --user enable --now "$(basename "$file")"` | `systemctl --user disable --now "$(basename "$file")"`，核实本次链接后移除并重新加载 |

共享工具只读，操作系统服务权限由本机控制。异常退出遗留 `tunnel.pid` 时先核实进程、启动器和监听归属。确认旧进程已退出且无并发启动，再保全旧标记并重新启动。不要仅凭文件年龄判断。

<a id="gitlab"></a>

## 5　可选远端证据

Git 配置显式加 `"gitlab": true`，把下面的配置放在该状态目录 `gitlab.json`，权限 0400。以本机安全入口提供专用只读令牌文件 `gitlab.token`，同样为 0400。macOS 可在 JSON 中同时给出 `keychainService` 和 `keychainAccount` 改用钥匙串。令牌只交给核实的 HTTPS 服务。固定启动和文件夹模式均不注册 GitLab。

```json
{"origin":"https://gitlab.example.org","projectId":123,"projectPath":"team/repo"}
```

远端授权另算。合并请求差异仅返回活跃快照内且两端路径都获准的文件。标题、说明、流水线和作业日志属于远端项目资料，不能用本机路径白名单代替其权限核对。未获准查这些内容时保持关闭。GitHub 走已有官方连接，按完整 SHA 独立核验，公共 CLI 不读取 GitHub 凭据。

<a id="upgrade"></a>

## 升级、回退、卸载

1. 记录来源、完整 SHA、原配置、活动 ID 与固定版本。先在新目录验证同一版本的插件和 CLI。保留旧运行目录与锁文件。使用 Git 插件源时核实原来源与版本，先移除本插件和专属市场，再按主页加入目标 SHA。不要删除共享市场。
2. 静默试读后确认服务空闲，停止原实例。运行路径改变时保全旧服务文件与 `tunnel.yaml`，按同一绑定重新生成配置，核实来源再启动。用原快照和新快照各试读，核对实际网页工具。失败时停用新实例，恢复旧定义与安装路径，在授权范围不变时复验原版本。
3. 完全卸载时按上表停服务，撤销网页应用和隧道的授权。若曾注册本地 Codex MCP，先执行 `node "$setup" unregister "$prefix" collab-app "$cfg"`。再执行以下命令。私有配置、凭据、快照与回执独立保留，按本机策略处理。确认没有其他消费者后才清理专用安装目录。

```sh
codex plugin remove codex-collaboration@collaboration-tools
codex plugin marketplace remove collaboration-tools
```

<a id="limits"></a>

## 读取规则和故障处理

- 共享对象是获准的常规 UTF-8 文件。排除隐藏路径、以 `.state` 结尾的路径、凭据目录与常见密钥文件（含 `.token`）、链接、二进制和超限文件。单文件上限 8 MiB，单补丁上限 20 MiB，单快照文本总量上限 160 MiB。凭据扫描命中的文件及关联补丁会一起排除。
- 源码和工作区补丁使用原始文件字节。Git 的重命名表现为删除和新增，合并提交以第一父提交为基线，根提交以空树为基线。历史只返回从快照 HEAD 可达、路径和内容均获准的资料。
- 成功的原文和逐文件差异结果带有整个文件或补丁的 `sha256`。截断时各段沿用同一个摘要。工具级错误带有 `isError` 和错误码，批读时逐项检查 `error`。
- 首次 `repo_snapshot` 返回 `snapshotKind`、`capturedAt` 和 `tools`。传完整 `expectedHead` 时由 `headMatches` 核对基线，省略时值为 null。相同 HEAD 仍可能对应不同的工作区。快照 ID 以本轮本机回执为准。
- 正文用 `nextStartLine` 和 `nextStartColumn` 续读。搜索结果、提交和补丁清单返回 `nextCursor` 时，在同一快照沿用原条件，把该值传作 `cursor`。历史每次最多检查每笔提交的 16 个候选路径，可返回空页和续查游标。读取提交原文若返回 `pendingVisibility`，先用该游标确认可读性，再按行列续读。游标只在本服务进程有效，失效后从第一页重新查询。
- 影响获准路径的 Git 属性规则有冲突时，先解决冲突再采集。文件和同名目录互换时，删除与新增各自保留补丁。
- 快照准备失败时，原启用版本可继续读。检查私有配置、目录权限、Git 版本和扫描器。遇到 Git 或工作文件正在修改，等写入完成后重试。遇到启用冲突先检查并发采集和实际指针。系统文件锁在持有者关闭后释放，保留 `.activation.lock` 文件。
- 快照目录包含获准文件的完整私有副本。按需要在本机保留固定版本。清理旧版本前先确认当前和固定会话使用的快照 ID。
