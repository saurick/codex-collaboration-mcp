# Codex × ChatGPT 协作指南

把任务交给 Codex，把需要复核的部分交给网页 Chat。只讨论文字时无需项目。需要查文件时，Chat 通过只读工具查看你选定的版本。

**[打开交互指南 ↗](https://saurick.github.io/codex-collaboration-mcp/)**　·　[安装与连接](docs/installation.md)　·　[发起协作](docs/collaboration.md)　·　[嵌入项目](docs/embedding.md)　·　[离线版](docs/guide.html)

[![交互指南预览。按任务切换纯对话、普通文件夹和 Git 仓库，在同一页复制请求、查看步骤。](docs/guide-preview.webp)](https://saurick.github.io/codex-collaboration-mcp/)

<a id="start"></a>

## 先选 Chat 可以看到什么

| 想做的事 | 共享范围 | 从这里开始 |
| --- | --- | --- |
| 讨论方案、修改文字 | 只发本轮文字 · 0 个工具 | [纯对话 →](https://saurick.github.io/codex-collaboration-mcp/#start-chat) |
| 核对笔记和说明 | 指定文件或目录 · 3 个工具 | [普通文件夹 →](https://saurick.github.io/codex-collaboration-mcp/#start-folder) |
| 评审源码、改动和历史 | 获准的 Git 路径 · 10 个工具 | [Git 仓库 →](https://saurick.github.io/codex-collaboration-mcp/#start-git) |

**第一次用？** 展开对应场景，复制给 Codex。文件和路径均为示例，请按实际授权替换。

<details>
<summary><strong>只讨论文字</strong>　不用创建项目或连接本机文件</summary>

<!-- guide:task-chat -->
```text
请核对 https://github.com/saurick/codex-collaboration-mcp 的来源和完整提交号，按 README 安装或复用同版插件。
用 $chat-collaboration 把我的问题交给网页 Chat。只讨论我提供的文字，不读取本机文件，不创建项目。
请它指出这段说明中最容易误解的一步，给出改写，并说明理由。
```

</details>

<details>
<summary><strong>一起读文件夹</strong>　让 Chat 引用具体文件和行号</summary>

<!-- guide:task-folder -->
```text
请核对 https://github.com/saurick/codex-collaboration-mcp 的来源和完整提交号，按 README 安装或复用同版插件。
用 $collaboration-setup 为指定的普通文件夹配置只读协作，只共享 notes 子目录。先核对清单和网页应用，按本轮快照 ID 静默试读。
用 $chat-collaboration 请网页 Chat 核对说明中的日期是否一致，附上快照 ID、文件路径和行号。
```

</details>

<details open>
<summary><strong>评审 Git 改动</strong>　先在本机测试，再请 Chat 复核</summary>

<!-- guide:task-git -->
```text
请核对 https://github.com/saurick/codex-collaboration-mcp 的来源和完整提交号，按 README 安装或复用同版插件。
用 $collaboration-setup 为当前 Git 仓库配置独立的只读连接，只共享 src 和 tests。核对网页应用，按快照 ID 和 HEAD 静默试读。
本地测试通过后，用 $chat-collaboration 请网页 Chat 评审未提交改动。按差异层给出证据路径和行号，发现问题先在本地复现，再修复并复验。
```

</details>

> [!TIP]
> **不用再发一条“连接正常吗”。** 先静默检查。核实账号、目标和权限后，第一条就发正式问题。后续补证沿用同一会话。[查看首发例外](docs/collaboration.md#codex-led-review)

## 两项 Skill，分别在哪一步用

[`$collaboration-setup`](plugin/skills/collaboration-setup/SKILL.md) 负责接入、隔离和试读。[`$chat-collaboration`](plugin/skills/chat-collaboration/SKILL.md) 负责核对目标、发起评审和验收。只讨论文字时直接用后者。

### 手动安装插件

在支持 `codex plugin` 的终端执行。先核对来源和完整提交号。已有同名市场时先核实归属，避免覆盖其他配置。

<!-- guide:source -->
```sh
repo=https://github.com/saurick/codex-collaboration-mcp.git
git ls-remote "$repo" refs/heads/main
```

把核实过的 40 位提交号填入 `sha`。保留安装输出里的 `installedPath`，接入文件时会用到。

<!-- guide:plugin -->
```sh
sha='<已核实的 40 位提交号>'
codex plugin marketplace add "$repo" --ref "$sha"
codex plugin add codex-collaboration@collaboration-tools --json
codex plugin list --marketplace collaboration-tools --json
```

确认 `installed` 与 `enabled` 都为 `true`。**纯对话到这里就可以开始。** 文件模式继续[安装本机工具和专用连接](docs/installation.md#install-cli)。每位使用者保留自己的授权、配置和凭据。

## 按当前进度继续

| 当前需要 | 交互操作 | 详细说明 |
| --- | --- | --- |
| 已安装，想知道哪里没连上 | [逐项检查](https://saurick.github.io/codex-collaboration-mcp/#check-git) | [本机和网页分别怎么验](docs/installation.md#tunnel) |
| 开始一次协作 | [填写交接内容](https://saurick.github.io/codex-collaboration-mcp/#collaborate-git) | [发送什么、如何核实](docs/collaboration.md#handoff-example) |
| 需要固定或撤销版本 | [查看版本变化](https://saurick.github.io/codex-collaboration-mcp/#snapshots-git) | [快照与查看器](docs/installation.md#snapshots) |
| 核实评审是否完整 | [核对验收条件](https://saurick.github.io/codex-collaboration-mcp/#review-git) | [索引覆盖与测试回执](docs/collaboration.md#project-evidence) |
| 想查合并请求或 CI | [工具速查](https://saurick.github.io/codex-collaboration-mcp/#tools-git) | [单独启用 GitLab 的 4 个工具](docs/installation.md#gitlab) |
| 维护现有服务 | [项目集成](https://saurick.github.io/codex-collaboration-mcp/#embed-git) | [公共模块及宿主边界](docs/embedding.md) |

> [!IMPORTANT]
> 快照保存获准文本的完整副本。检查排除项与实际清单，配置和状态放在来源目录外。远程工具只读，安装、切换版本、撤销和执行测试计划都在本机进行。

<details>
<summary><strong>离线阅读、验证与维护文档</strong></summary>

在 GitHub 打开 [guide.html](docs/guide.html)，使用 **Download raw file** 下载单文件并用浏览器打开。网页和离线版使用同一份文件，无需加载外部脚本。

从源码根运行下面的检查。常用命令和请求模板保存在各专题标记的代码块里。改动这些代码块或 [指南源文件](https://github.com/saurick/codex-collaboration-mcp/tree/main/scripts/guide) 后运行 `node scripts/build-guide.mjs` 重新生成指南。发布源为 `main` 的 `docs/` 目录。

```sh
npm ci --ignore-scripts
node scripts/build-guide.mjs --check
npm test
npm pack --dry-run --ignore-scripts
```

浏览器验收另需 Playwright Chromium 与 Mermaid。用 `DOCS_TEST_ROOT` 指向安装这两项依赖的目录，再执行 `node scripts/check-docs.mjs`。检查导航、场景、示例复制、手动进度、图表和窄屏布局。参考 [OpenAI 插件打包](https://developers.openai.com/plugins/build/plugins) 与 [Secure MCP Tunnels](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)。

</details>
