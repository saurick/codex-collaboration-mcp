# Codex Collaboration MCP

**把问题交给 Codex，让 ChatGPT 按同一份材料复核。** 可以只讨论文字，也可以共享文件夹或 Git 仓库里选定的内容。两项 Skill 随插件分发，文件读取按需接入。

[快速安装](#start) · [下载离线交互指南](https://raw.githubusercontent.com/saurick/codex-collaboration-mcp/main/docs/guide.html) · [连接网页 Chat](docs/installation.md#tunnel) · [评审和验收](docs/collaboration.md) · [嵌入已有项目](docs/embedding.md)

[![协作指南的 Git 模式。左侧显示操作步骤，右侧可切换示例请求、命令和通过标准。](docs/guide-preview.webp)](docs/guide.html)

> 将 [guide.html](docs/guide.html) 保存到本机，用浏览器打开。选模式后可直接复制完整安装与接入请求，查看步骤和排错路径。页内只在当前标签页会话记住所选模式。单文件离线运行，不访问你的目录。

<a id="start"></a>

## 把这段话发给 Codex

```text
请从 https://github.com/saurick/codex-collaboration-mcp 接入 Codex 与 ChatGPT 协作。
核对仓库与完整提交号，按 README 安装并验证两项 Skill。
我需要评审当前 Git 仓库里的 src 和 tests。请先核对共享范围，配置独立的只读连接。
先在本机静默试读。网页送验时把正式问题作为第一条消息，保留链接和证据。
```

按需替换第三行。如果只讨论文字，写「只讨论我提供的文字，不读文件」。如果要一起读普通文件夹，写明目录和允许读取的相对路径。接入仍需本机具备相应能力和授权。

| 你的目的 | 要准备什么 | Chat 可用的工具 |
| --- | --- | --- |
| 讨论方案、改文字 | 已核实的普通 Chat，不需要项目 | **0** 个，无文件访问 |
| 从笔记和说明查证 | 普通目录 + 可读路径 + 专用连接 | **3** 个，核对快照、搜索、读原文 |
| 评审代码与历史 | 完整 Git 工作区 + 可读路径 + 专用连接 | **10** 个，含差异、提交、整份变更索引和对账 |
| 查远端合并请求和 CI | Git 模式另行授权并配置 GitLab | **另加 4** 个，只读查询。GitHub 可按需使用官方连接 |

### 安装两项 Skill

在具备 `codex plugin` 的终端运行。首次取得来源后核对完整提交，再安装同一版本。已有同名来源先核对，不覆盖其他人的配置。

```sh
repo=https://github.com/saurick/codex-collaboration-mcp.git
git ls-remote "$repo" refs/heads/main
sha='<把已核验的 40 位提交号填在这里>'
codex plugin marketplace add "$repo" --ref "$sha"
codex plugin add codex-collaboration@collaboration-tools
codex plugin list --marketplace collaboration-tools --json
```

- [`$collaboration-setup`](plugin/skills/collaboration-setup/SKILL.md) 选择模式、按完整提交安装 CLI、生成配置并检查连接。已有服务可直接[复用公共模块](docs/embedding.md)。
- [`$chat-collaboration`](plugin/skills/chat-collaboration/SKILL.md) 核对目标，发送正式问题，按证据复核答复。同一任务沿用原对话。
- 插件安装后检查 `installed` 和 `enabled`。使用支持插件的 Codex 会话。**需要读文件**时继续[本机安装与网页接入](docs/installation.md)，每位使用者保留自己的私有配置、凭据和快照。

## 一次协作怎么走

```mermaid
flowchart TB
    A["选问题与范围"] --> B{"需要文件？"}
    B -->|需要| C["筛选 · 扫描 · 固定版本"]
    C --> D["静默试读"]
    B -->|只谈文字| E["核对目标 Chat"]
    D --> E
    E --> F["发正式问题"]
    F --> G["读回证据"]
    G --> H{"能复现？"}
    H -->|有缺口| I["本机补证或修复"]
    I --> F
    H -->|符合标准| J["记录结论与链接"]
```

本机 `probe` 会列工具、核对版本，并在有可读文件时试读一行。文件评审要看到 `ready=true` 和 `sourceRead=true`，Git 还要核对 `headMatches=true`。隧道健康、网页实际取证和验收意见分别核对。通常无需发送「连通吗」。若必须预先取得链接或标题，按[首发例外与异常恢复](docs/collaboration.md#codex-led-review)处理。

| 想看什么 | 入口 |
| --- | --- |
| 安装、升级、回退、移除 | [安装与生命周期](docs/installation.md#install-cli) · [排错](docs/installation.md#limits) |
| 版本切换与撤销 | [工作区、仅提交、固定版本的差别](docs/installation.md#snapshots) |
| 看目录分布，复制精确取证参数 | [导出自己的离线快照查看器](docs/installation.md#snapshot-viewer) |
| 确认每个目录和补丁块都在索引内 | [全量评审对账](docs/collaboration.md#project-evidence) |
| 复用测试结果 | [生成和核验本地回执](docs/collaboration.md#receipt) |

## 共享边界

**快照含完整获准文本。** 配置和状态放在来源目录之外。按项目隔离连接。先核对清单及排除项，扫描不能替代人工确认。所有 MCP 工具只读。安装、采集、切换、撤销、执行验收计划均限本机。用户是否授权共享、网页应用是否可用、远端 CI 是否通过，各自独立确认。

## 开发验证

```sh
npm ci --ignore-scripts
npm test
npm pack --dry-run --ignore-scripts
```

测试使用合成文件和临时仓库。可选浏览器检查需要单独准备 Playwright Chromium 和 Mermaid。令 `DOCS_TEST_ROOT` 指向安装这两项依赖的目录，运行 `node scripts/check-docs.mjs`。它会渲染文档图表，检查五档视口、三种模式、复制反馈和文件夹查看器。

参考 [OpenAI 插件打包](https://developers.openai.com/plugins/build/plugins) 与 [Secure MCP Tunnels](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)。
