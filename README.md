# Codex × ChatGPT

<a id="start"></a>

**ChatGPT 独立评审，Codex 本地复验。**

直接讨论一段文字，或通过只读 MCP 让 ChatGPT 查阅选定的文档、源码和 Git 差异，把问题定位到具体行。

[快速开始](#quick-start) · [评审示例](#review-example) · [接入文件](#files) · [交互指南](https://saurick.github.io/codex-collaboration-mcp/)

<p align="center">
<picture>
  <source media="(max-width: 640px)" srcset="docs/overview-mobile.svg">
  <img src="docs/overview.svg" alt="Codex 核对授权并提问，ChatGPT 独立找反例、引用证据，Codex 本地复现并复测。只有查文件才需要只读 MCP。">
</picture>
</p>

- **[纯对话](https://saurick.github.io/codex-collaboration-mcp/#start-chat)**　只发获准的文字，比较方案或改写提示。
- **[文件夹](https://saurick.github.io/codex-collaboration-mcp/#start-folder)**　对照两份说明，引用原文和行号。
- **[Git 仓库](https://saurick.github.io/codex-collaboration-mcp/#start-git)**　评审代码，区分暂存、未暂存改动和提交历史。

<a id="quick-start"></a>

## 快速开始

先试一次纯对话。需要支持插件的 Codex 和可用的 ChatGPT 会话，无需安装 MCP 服务、配置隧道或开放文件。

### 1. 安装协作插件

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

### 2. 给 Codex 一个具体问题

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

[填写评审问题](https://saurick.github.io/codex-collaboration-mcp/#collaborate-git) · [查看验收清单](https://saurick.github.io/codex-collaboration-mcp/#review-git)

<a id="files"></a>

## 接入文件

插件提供两项 Skill。[协作](plugin/skills/chat-collaboration/SKILL.md)负责会话、发送和读回，[接入](plugin/skills/collaboration-setup/SKILL.md)负责配置与试读。MCP 只提供查询工具，无法代发消息或改写源文件。

**准备环境**　文件接入支持 macOS 和 Linux，需要 Node.js 22+、npm、ripgrep、支持 `dir` 的 Gitleaks 和 `lockf` 或 `flock`。Git 模式另需支持 `check-attr --source` 的 Git 和 `diff`。

在目标目录打开 Codex，按实际授权替换示例路径。下面的请求只做本地准备。

```text
用 $collaboration-setup
检查当前 Git 仓库和插件版本。
运行 doctor，只选 src 和 tests。
本机生成工作区快照，用 probe 试读。
给出快照 ID 和完整 HEAD。
列出排除项和试读结果。
先不要连接远端或发消息。
```

- **文件夹**　将上面的 Git 仓库改为仓库外的普通目录，指定获准的相对路径，去掉 HEAD 要求。试读应返回 `ready=true`、`sourceRead=true`。[文件夹接入步骤](https://saurick.github.io/codex-collaboration-mcp/#install-folder)
- **Git 仓库**　除上述两项试读结果外，还需 `headMatches=true`。工作区可能包含未跟踪文件。若只准共享已提交内容，使用隔离的干净副本和专用服务。[Git 接入步骤](https://saurick.github.io/codex-collaboration-mcp/#install-git)

本机试读通过后，另行确认目标工作区、应用、隧道和共享范围。连接后让 ChatGPT 在第一次正式请求中引用同一快照的一处已知原文，与本机对照。版本或内容不一致时，先[检查连接](https://saurick.github.io/codex-collaboration-mcp/#check-git)，暂停评审。

## 权限与证据

- **发给谁**　安装插件不会授权外发。每次发送前核对本轮授权或仍有效的项目预授权、接收方和材料。仅限普通 Chat 时，须先确认同一会话 `isWork=false`，无法确认就停发。
- **如何收发**　优先用 Codex 内置会话接口。需要选择模型、上传附件或选择应用时，按授权使用官方网页。送达不明先读回，避免重复发送。[会话与协作](https://saurick.github.io/codex-collaboration-mcp/#collaborate-chat)
- **查的是哪一版**　同一个 HEAD 可以对应多份未提交改动，需同时核对快照 ID。切换默认快照后，原先固定的版本仍可能可读。[固定与撤销](https://saurick.github.io/codex-collaboration-mcp/#snapshots-git)
- **能证明什么**　全量评审需 `complete=true` 且四项索引计数一致，才能说明变更索引已覆盖。实际行为还要看同版复现和测试结果。凭据、原始日志和可执行测试计划留在本机。

## 开发与集成

接入现有项目时，先用 `repo_snapshot` 核对快照类型、版本和实际可用的工具。按任务选择查询入口。

| 查询入口 | 用途 |
| --- | --- |
| `read_source` | 按行列读取原文。文件夹和 Git 都可用 |
| `read_diff` | 分别查暂存区和工作区的补丁 |
| `read_commit_diff` | 用完整提交号查看历史改动 |
| `verify_change_coverage` | 用变更索引的分页回执核对评审遗漏 |
| `gitlab_ci` | 另行授权并启用 GitLab 后查流水线和作业 |

[工具速查](https://saurick.github.io/codex-collaboration-mcp/#tools-git) · [嵌入现有项目](https://saurick.github.io/codex-collaboration-mcp/#embed-git) · [升级与移除](https://saurick.github.io/codex-collaboration-mcp/#maintain-git) · [常见问题](https://saurick.github.io/codex-collaboration-mcp/#faq-git)

在仓库根目录运行以下命令。浏览器检查需要将 `DOCS_TEST_ROOT` 指向已安装 Playwright 和 Chromium 的项目根目录。

```sh
npm ci --ignore-scripts
npm test
node scripts/build-guide.mjs --check
node scripts/check-docs.mjs
```

编辑[指南与图解源文件](https://github.com/saurick/codex-collaboration-mcp/tree/main/scripts/guide)后运行 `node scripts/build-guide.mjs`，再执行上述检查。GitHub Pages 从 `main/docs` 发布，与[离线版](https://github.com/saurick/codex-collaboration-mcp/raw/refs/heads/main/docs/guide.html)共用同一份 HTML。
