[协作指南](../README.md)　/　**安装与连接**　　 [按你的场景查看步骤 ↗](https://saurick.github.io/codex-collaboration-mcp/#install-git)

# 把指定的文件接入网页 Chat

先[安装两项 Skill](../README.md#start)。**只讨论文字？** 已经可以[发起协作](collaboration.md#handoff-example)，无需执行下面的步骤。只需本机客户端时，完成第 3 步即可。

[![文件接入路线。本机选择范围、生成快照并试读，通过独立隧道让网页 Chat 查证。](figures/connection.svg)](https://saurick.github.io/codex-collaboration-mcp/#install-git)

[装 CLI](#install-cli)　·　[选路径](#repository-config)　·　[试读](#snapshots)　·　[连网页](#tunnel)　·　[升级与移除](#upgrade)　·　[排错](#limits)

<a id="install-cli"></a>

## 1　安装本机工具

让 `$collaboration-setup` 代办，或在使用者自己的 macOS / Linux 终端按顺序执行。**示例使用同一终端中的变量。** 每步核对输出，有错误先停在该步。

| 两种文件模式都需要 | Git 仓库另需 | 接入网页另需 |
| --- | --- | --- |
| Node.js 22+、npm、rg、支持 `dir` 的 Gitleaks、系统 lockf 或 flock | diff、支持 `check-attr --source` 的 Git | tunnel-client、curl、lsof 和工作区权限 |

使用[插件安装步骤](../README.md#start)中核实的 `sha`。把安装输出的 `installedPath` 填入下方。在来源目录外选一个新的安装位置。

<!-- guide:cli -->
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

**核对**　CLI 与插件版本一致。安装脚本禁用 npm 安装脚本，核对 GitHub 归档来源、版本和锁文件完整性字段。同名目录已经存在时先查原安装。保留 `package-lock.json`，可用 `npm ci --ignore-scripts --prefix "$prefix"` 复装。

<details>
<summary><strong>已有源码或需要分发安装包</strong></summary>

在源码根目录执行 `npm ci --ignore-scripts`，设置 `cli="$PWD/bin/codex-collaboration-mcp.mjs"`。本地市场用 `codex plugin marketplace add "$PWD"`，再按主页安装插件。

```sh
archive="$(npm pack --ignore-scripts --silent)"
shasum -a 256 "$archive" > "$archive.sha256"
shasum -a 256 -c "$archive.sha256"
```

接收者从可信渠道核对摘要后，在文件所在目录执行 `npm install --ignore-scripts --prefix "$prefix" "./$archive"`。归档包含锁文件、插件、文档和运行代码，安装依赖仍需网络或本机缓存。不要打包个人配置或状态目录。

</details>

<a id="repository-config"></a>

## 2　给每个来源单独划范围

只选下面的一种，先替换路径。`root` 是来源根，`cfg` 是外部私有配置。`init` 只在首次接入时运行。

### 普通文件夹

示例只共享 `notes`。没有 Git 忽略规则，目录不能位于 Git 工作区内。遇到嵌套仓库时缩小路径或为它单独接入 Git。

<!-- guide:init-folder -->
```sh
cfg="$base/library.json"
root="$HOME/Documents/library"
"$cli" doctor folder
"$cli" init "$cfg" folder "$root" notes
```

### Git 仓库

示例只共享 `src` 和 `tests`。使用有提交记录的完整非裸工作区根。允许范围内的未跟踪文件和可验证的提交历史也可能被读到。

<!-- guide:init-git -->
```sh
cfg="$base/app.json"
root="$HOME/projects/app"
"$cli" doctor git
"$cli" init "$cfg" git "$root" src tests
```

**核对**　`doctor` 返回 `ready=true`。`init` 创建 0600 配置和旁边的 0700 `.state` 目录。首次采集将状态绑定到配置路径、来源和模式。

<details>
<summary><strong>手工配置、多个项目和收窄权限</strong></summary>

每份配置使用绝对路径 `repositoryRoot`、`stateDirectory` 和非空的相对路径数组 `allowPaths`。目录归当前用户，私有状态与来源互不包含。旧版未声明 `mode` 的配置按 Git 处理。

每个项目使用独立的配置、状态、应用和隧道。授权收窄时，先停止按旧规则运行的实例、撤掉旧访问，再按新授权重新采集和核对。不能靠更改本地配置收回已发送的材料。

</details>

<a id="snapshots"></a>

## 3　固定版本，静默试读

复制对应的命令。它会启用新快照，保留可供续评的版本，再用本机 stdio 启动独立子进程核对只读工具、ID 和文件摘要。**不会发送 Chat 消息。**

<details>
<summary><strong>普通文件夹</strong>　核对刚生成的快照 ID</summary>

<!-- guide:probe-folder -->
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

</details>

<details open>
<summary><strong>Git 仓库</strong>　同时从本机仓库独立读取 HEAD</summary>

<!-- guide:probe-git -->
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

**核对**　保存输出中的完整 `snapshotId`。查看 `snapshotKind`、`head`、`excluded` 和清单。`ready=true` 表示服务可用。文件评审还需要 `sourceRead=true`。Git 同时需要 `headMatches=true`。

<a id="snapshot-viewer"></a>

### 打开自己的快照查看器

<!-- guide:viewer -->
```sh
"$cli" visualize "$cfg" "$base/view.html"
```

选择新文件名，固定查看某版时在最后追加完整 ID。浏览器可按目录筛选、选择文件、复制查询参数。Git 工作区还有差异层和评审索引。查看器不嵌入正文，但含路径和摘要，仍需私下保管。

<details>
<summary><strong>版本切换与撤销</strong>　查看操作对默认版和固定版的影响</summary>

[打开交互版本图 ↗](https://saurick.github.io/codex-collaboration-mcp/#snapshots-git)

| 本机命令 | 默认版本 | 评审访问 |
| --- | --- | --- |
| `snapshot "$cfg"` | 启用当前输入 | 不为上一版自动增加读取权 |
| `snapshot "$cfg" --for-review` | 启用当前输入 | 固定本次和同范围上一版 |
| `snapshot "$cfg" --for-review --committed` | 保持工作区版 | 仅 Git，固定 HEAD 树，返回 `pinned` |
| `activate "$cfg" "$id"` | 启用指定的非 committed 版 | 先核对内容和授权 |
| `revoke "$cfg" "$id"` | 保持当前版 | 撤销非当前 ID，再次操作返回 `not-pinned` |

`id` 为本机已核实的完整 ID。撤销不删除本机副本，不关闭以 `serve "$cfg" "$id"` 独立启动的固定服务，也不能收回已传出的内容。若仅授权共享提交，使用隔离的干净检出和专用连接，避免工作区或其他固定版本仍可读。

</details>

<details>
<summary><strong>本机 stdio 客户端或可选 Codex 注册</strong></summary>

客户端用 `node` 启动，参数为 `/完整路径/bin/codex-collaboration-mcp.mjs serve /完整路径/app.json`。只给网页使用时跳过下面的注册。

明确允许当前 Codex 配置下的会话访问时，使用唯一的 `collab-` 名称。脚本先试读并检查同名冲突，再注册和回读。

<!-- guide:register -->
```sh
node "$setup" register "$prefix" collab-app "$cfg"
```

</details>

<a id="tunnel"></a>

## 4　让网页 Chat 实际取证

**每个来源单独连接。** 先按 [OpenAI 隧道指南](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) 确认组织、工作区、权限和现有隧道，安装可信的 `tunnel-client` 并检查 PATH。

**① 准备配置**　使用已核实的 `tunnel_id`。只生成配置，检查通道 `main` 和目标命令。

<!-- guide:prepare -->
```sh
"$cli" tunnel "$cfg" prepare "$tunnel_id"
```

> [!WARNING]
> 通过本机安全入口把受限运行密钥放入 `stateDirectory/runtime.key`，仅当前用户可读，权限 0400。不要在消息、命令、截图或仓库中放密钥。使用专用钥匙串启动器的项目沿用原机制。

**② 启动与检查**　分两个终端执行。

**终端 A**　保持前台进程运行。

<!-- guide:tunnel-run -->
```sh
"$cli" tunnel "$cfg" run
```

**终端 B**　先设置相同的 `cli` 和 `cfg`，检查最近轮询。

<!-- guide:tunnel-check -->
```sh
"$cli" tunnel "$cfg" check
```

核对 PID、回环监听端口、MCP 子进程和最近轮询。`idle` 只表示当时是否空闲。

**③ 网页取证**　在获准工作区连接同一隧道与应用。工具有变化时刷新。选中正确应用，在第一条正式问题中要求 Chat 读取 `repo_snapshot` 和一处已知原文。对照 ID、路径和摘要。

[逐项检查连接 ↗](https://saurick.github.io/codex-collaboration-mcp/#check-git)　·　[发起第一次协作 →](collaboration.md#handoff-example)

<details>
<summary><strong>可选自启动</strong>　macOS 和 Linux</summary>

`"$cli" tunnel "$cfg" service` 只生成用户服务定义。核对输出的 `file`，确认空闲后用 Ctrl+C 停止前台实例。已有同名文件或服务时先核实归属。每次只运行一个实例。

**macOS**　把生成的 plist 复制到 `~/Library/LaunchAgents/`。`target` 为复制后的绝对路径。

<!-- guide:service-mac -->
```sh
launchctl bootstrap "gui/$(id -u)" "$target"
# 停用时单独执行
# launchctl bootout "gui/$(id -u)" "$target"
```

**Linux**　`file` 为生成的 service 文件绝对路径。

<!-- guide:service-linux -->
```sh
systemctl --user link "$file"
systemctl --user daemon-reload
systemctl --user enable --now "$(basename "$file")"
# 停用时单独执行
# systemctl --user disable --now "$(basename "$file")"
```

启动后再做 `check`。停用后确认进程退出，只移走本次安装的定义或链接。Linux 再执行 `systemctl --user daemon-reload`。

</details>

<a id="gitlab"></a>

## 另接 GitLab 时，共享范围有什么变化

仅在 Git 配置明确设置 `"gitlab": true` 时启用。将以下内容放到该状态目录的 `gitlab.json`，权限 0400。用本机安全入口提供同权限的 `gitlab.token`，或在 macOS 同时指定 `keychainService` 和 `keychainAccount`。只向核实的 HTTPS 服务提供专用只读令牌。

<!-- guide:gitlab -->
```json
{"origin":"https://gitlab.example.org","projectId":123,"projectPath":"team/repo"}
```

| 工具 | 取证范围 |
| --- | --- |
| `gitlab_merge_requests` | 合并请求、说明与提交 |
| `gitlab_merge_request_diff` | 两端路径均获准且在活动快照中的文件 |
| `gitlab_ci` | 指定提交的流水线和作业 |
| `gitlab_job_log` | 作业日志及其提交 |

标题、说明、流水线和日志均需独立授权。本机白名单不能代替远端权限。固定启动与文件夹模式不注册 GitLab。GitHub 使用已有官方连接，通用 CLI 不读取 GitHub 凭据。

<a id="upgrade"></a>

## 升级、回退、卸载

```mermaid
flowchart LR
    A["保留原安装与 ID"] --> B["新目录试读"]
    B -->|通过且空闲| C["切换连接"]
    C --> D{"网页读回一致？"}
    D -->|是| E["保留新版"]
    D -->|否| F["停用并恢复旧版"]
```

- **升级**　记录来源、完整 SHA、配置、活动 ID 和固定列表。保留旧目录与锁文件。新目录先核对插件、CLI 和快照。插件源需要重新加入时，先确认市场为本插件独占，再按[主页](../README.md#start)加入目标 SHA。
- **切换与回退**　确认空闲再停原实例。路径变化时保全服务文件与 `tunnel.yaml`，按同一绑定重新生成配置。切换后试读新旧 ID 和网页应用。失败时先停新实例，确认授权范围没有收窄后恢复原定义和安装路径。
- **卸载**　停用本次服务，撤销对应的网页应用与隧道授权。注册过本地 MCP 时先执行 `node "$setup" unregister "$prefix" collab-app "$cfg"`。核实其他消费者后再移除专用安装，私有凭据、配置、快照和回执单独处理。

<!-- guide:remove -->
```sh
codex plugin remove codex-collaboration@collaboration-tools
# 确认该市场没有其他使用者后再移除
# codex plugin marketplace remove collaboration-tools
```

<a id="limits"></a>

## 遇到问题，停在哪一步

[按症状排查 ↗](https://saurick.github.io/codex-collaboration-mcp/#faq-git)

| 看到的现象 | 先查什么 |
| --- | --- |
| `doctor` 缺少依赖 | 按当前模式检查 PATH、Git、扫描器和文件锁，不要跳过扫描 |
| 采集失败或 `conflict` | 保留原版本。检查 Git 属性冲突、正在写入的文件或指针。退出码 2 时先读回，不手动删除 `.activation.lock` |
| `sourceRead=false` | 查看允许路径和排除项。仅有删除补丁时没有可试读的当前文件 |
| 版本不符 | 同时核对快照 ID、模式和 Git 基线，避免误用同名应用 |
| 本机可用，网页没有工具 | 核对应用和隧道绑定、轮询及实际选中的工具 |
| 启动遗留 `tunnel.pid` | 先查进程、启动器与监听归属。确认旧进程已退出且没有并发启动，再保全标记并恢复 |

<details>
<summary><strong>哪些文件会被排除，长文件如何继续读</strong></summary>

- 只收常规 UTF-8 文本。隐藏路径、以 `.state` 结尾的路径、凭据目录、常见密钥文件（含 `.token`）、链接、二进制和超限文件排除。扫描命中的文件和关联补丁一起排除。
- 单文件 8 MiB、单补丁 20 MiB、单快照文本合计 160 MiB。原文和工作区补丁使用原始字节。
- Git 还检查 `export-ignore`。重命名表现为删除与新增。合并提交对比第一父提交，根提交对比空树。文件和同名目录互换时分别保留删除与新增。
- 历史仅返回从快照 HEAD 可达且获准的内容。每次每笔提交最多检查 16 个候选路径，空页可能仍有 `nextCursor`。`pendingVisibility` 表示还要用 `cursor` 确认原文可读性。游标只在本进程有效，过期后回到第一页。
- 逐文件差异和原文返回的是整份内容的 `sha256`。工具级错误带 `isError` 和错误码，批读逐项查看 `error`。[查看续读与对账](collaboration.md#project-evidence)。

</details>
