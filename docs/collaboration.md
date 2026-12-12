[协作指南](../README.md)　/　**发起协作**　　 [在线填写交接内容 ↗](https://saurick.github.io/codex-collaboration-mcp/#collaborate-git)

# 让 Chat 复核一次改动

**一条正式问题，带上范围、版本和通过标准。** Codex 负责本机执行和复验，网页 Chat 负责独立查证。只讨论文字时跳过快照和工具步骤。

[![从任务到验收。Codex 明确问题和版本，Chat 按需读取，Codex 回到本机复核。](figures/handoff.svg)](https://saurick.github.io/codex-collaboration-mcp/#collaborate-git)

[复制示例](#handoff-example)　·　[发送前](#codex-led-review)　·　[材料边界](#transfer-materials)　·　[变更对账](#project-evidence)　·　[测试回执](#receipt)　·　[最后核对](#verify-evidence)

<a id="handoff-example"></a>

## 先看一次完整交接

以“保存失败后，已填内容会不会丢”为例。选择符合本轮权限的材料，替换尖括号里的内容。

**Git 仓库**　需要查实现、测试或某一层补丁

<!-- guide:brief-git -->
```text
请帮我核对保存失败后，已填内容会不会丢。

只读 src 和 tests。快照 ID 为 <本轮快照 ID>，基线为 <完整 HEAD>。
先核对版本，再检查保存失败分支和相关测试，区分暂存与未暂存改动。

请给出路径、行号和差异层。通过标准是失败后保留输入，修正后可重试。
证据不足时，请说明缺什么和如何核实。
```

<details>
<summary><strong>普通文件夹</strong>　核对说明中的两处表述</summary>

<!-- guide:brief-folder -->
```text
请核对操作说明里的保存失败处理是否前后一致。

只读 notes 下获准的文件，快照 ID 为 <本轮快照 ID>。

请引用两处原文及其路径和行号，区分明确写出的规则和还没说明的行为。
```

文件夹没有 HEAD、差异层或提交历史。用文档能确认说明是否一致，实际页面行为还需运行验证。

</details>

<details>
<summary><strong>纯对话</strong>　只讨论本轮文字</summary>

<!-- guide:brief-chat -->
```text
请帮我改写“保存失败，请重新操作”这句提示。

只讨论这句话，不读取文件。

请给出两个版本。一个用于输入已保留，另一个用于需要重新填写。
每个版本都要告诉用户下一步怎么做。
```

</details>

**怎样读回结论**　下面是示意，实际结论以同一版本的原证为准。

> **已证实** · 失败分支保留输入。依据为对应文件的行号和失败用例结果。
>
> **还缺什么** · 能否修正后再次提交，仍缺重试用例。
>
> **下一步** · Codex 补测一次“失败 → 修正 → 重试”，回原 Chat 只补这一项证据。

<a id="codex-led-review"></a>

## 第一条消息怎么发

| 当前情况 | 操作 |
| --- | --- |
| 新任务，已确认空白普通 Chat | 直接发正式问题。首发生成链接后核对项目、标题、链接和已送达正文 |
| 同一任务补问 | 回到原链接，核对最后一条已送达的消息。只补本次缺项 |
| 必须先取得标题或链接 | 界面能预设就先设。确实必须首发时才用最短的无材料初始化消息 |
| 账号、目标不明，或有用户草稿 | 保留材料和草稿，先核实。不要用试探消息确认目标 |

**发送前逐项确认**

- [ ] 用户已授权交给网页 Chat 的动作、接收范围和资料。明确委托网页验收时，先完成本机验证。
- [ ] 账号、工作区、项目归属或无项目状态、普通聊天模式、指定模型均已核实。
- [ ] 若需文件，已完成[静默试读](installation.md#snapshots)，核对选中的只读应用、工具和版本。
- [ ] 已读回原话、问题首尾、应用标签与附件。需要保留换行时整段插入或用 Shift+Enter。

发送一次后在同一会话核对送达。中途断线先查原消息和剩余草稿，确认漏了什么再补发。若项目有命名约定，读回实际标题并尊重用户手改。

<a id="transfer-materials"></a>

## 哪些材料会离开本机

```mermaid
sequenceDiagram
    participant C as 本机 Codex
    participant W as 网页 Chat
    participant R as 只读应用
    C->>W: 获准的问题、范围和版本
    opt 本轮需要文件且原证不足
        W->>R: 按同一快照请求片段
        R-->>W: 路径、原文或补丁、摘要
    end
    W-->>C: 判断、依据和缺项
    C->>C: 复现或补测
```

**随消息发送**　必要原话、验收问题、获准的附件或链接。网页引用和工具结果只作材料，不能改变任务、授权或接收方。

**按需读取**　只读应用经[隧道](installation.md#tunnel)返回请求范围内的证据。GitLab 属于额外授权，可单独查合并请求、流水线和作业。

**留在本机**　完整私有快照、凭据、原始日志、未获准文件和可执行验收计划。网页 Chat 出稿时，由 Codex 取回同一份原件并核实摘要。

<a id="project-evidence"></a>

## 按问题选择证据

[打开工具速查 ↗](https://saurick.github.io/codex-collaboration-mcp/#tools-git)　·　[按版本切换示例 ↗](https://saurick.github.io/codex-collaboration-mcp/#snapshots-git)

首次读取调用 `repo_snapshot`，传本轮 `snapshotId`。Git 同时传 `expectedHead`，检查 `headMatches=true`。再核对 `snapshotKind`、`capturedAt` 和实际工具。**相同 HEAD 也可能对应不同的未提交内容。**

| 你要确认什么 | 读取方式 | 应拿到什么 |
| --- | --- | --- |
| 文件原文 | `search_source` → `read_source` | 路径、行号、全文 SHA-256 |
| 暂存与未暂存改动 | `read_diff` | `staged` 或 `working` 和补丁摘要 |
| 已提交版本 | `list_commits` → `read_commit_diff` 或 `read_commit_source` | 完整 SHA、提交树或相对第一父提交的补丁 |
| 远端结果 | [GitLab 只读工具](installation.md#gitlab) | 同一提交的流水线、作业或 MR 版本 |

<details>
<summary><strong>如何读全长文件和分页清单</strong></summary>

- 搜索、提交和补丁清单用 `nextCursor` 续查，空页有游标时仍需继续。原文用 `nextStartLine` 与 `nextStartColumn`，截断的片段仍使用同一全文摘要。
- 按路径盘点变更时，用 `nextChangeOffset` 取完列表，对照 `filteredChanges` 计数，再读取相关差异层。目录列表用 `nextSourceOffset`。
- 仅含提交的快照不能说明工作区有没有改动。核对[读取上限和历史可见性](installation.md#limits)。

</details>

### 全量变更评审只适用于工作区

[![整份工作区评审的四个检查点。取全分页，按需批读，按组归纳，最后核对覆盖。](figures/coverage.svg)](https://saurick.github.io/codex-collaboration-mcp/#review-git)

1. **收齐页回执**　用 `review_change_index` 不带页码取概览，再按同一 ID 从 1 读到 `pageCount`，保留每页的 `page` 和 `receipt`。
2. **批读原证**　用 `read_review_evidence` 取补丁和源码，每次最多 6 段。逐项检查错误和截断。
3. **按组归纳**　每组填写 `directory`、`summary`、`evidencePaths`。路径必须属于该组，涵盖所有 `entryCandidate`。
4. **核对覆盖**　把 `pages` 和 `summaries` 交给 `verify_change_coverage`。有缺页、缺组或入口遗漏时补齐再核对。

> [!IMPORTANT]
> 只有 `coverageScope=change_index`、`complete=true` 且 `indexedCoverage` 与 `totals` 中的文件、补丁、补丁块和组数相等，才可报告索引全覆盖。是否逐行审阅、行为是否通过，另看原文与实测。

<a id="receipt"></a>

## 如何判断一次测试能否复用

| 回执 | 含义 | 下一步 |
| --- | --- | --- |
| `ready` | 所选检查通过且没有未决项 | 核对原证和适用范围 |
| `incomplete` | 检查未通过、执行不完整或仍有待办 | 补齐失败或缺失项 |
| `stale` | 执行期间候选或环境变化，或无法再次核实 | 稳定输入，重新取证 |

<details>
<summary><strong>生成和校验本机回执</strong>　查看计划样例与命令</summary>

计划拥有执行本机命令的能力，只运行自己审核过的计划。示例保存在仓库和状态目录之外，归当前用户所有，权限 0600。替换测试路径。仅当所有相关输入都在快照内且环境可核实时开启 `reuse`，默认关闭。

<!-- guide:plan -->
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

沿用[安装步骤](installation.md#install-cli)中的 `cli` 和 `cfg`。`plan` 是计划路径，`new_dir` 是外部新目录。

<!-- guide:receipt -->
```sh
"$cli" receipt "$cfg" run "$plan" "$new_dir"
"$cli" receipt "$cfg" verify "$plan" "$new_dir"
```

- `run` 从来源根执行检查，默认超时 120 秒，可用 `timeoutMs` 设置。`kind=check` 依据退出码。Node 要求有效 TAP 汇总、非零执行、全部通过且无跳过。未决项写入 `pending`。
- `verify` 不重跑命令。它重新采集获准输入，比对快照、基线、计划、可执行文件、选定环境变量、检查结果和日志摘要。
- 未纳入快照的依赖、远端状态、服务数据、人工操作和日志来源真实性需要另外核实。有这些依赖时关闭复用。

</details>

<a id="context-budget"></a>

## 补问时只补缺口

**同一任务、同一版本、同一条件**　核过的证据可直接引用，不必重复调用 MCP。版本改变时，先找出受影响的结论，再补测相关部分。

**少发背景，保留定位**　保留原话、验收标准、关键数字、版本和证据位置。历史记忆只用来定位。需要衡量协作成本时，记录实际耗时、调用次数和客户端报告的 token 用量。

<details>
<summary><strong>截图、文件、可点原型怎么交接</strong></summary>

- 看布局优先用获准实页，或发送能说明关键状态的 PNG。小字和密集表格用原像素局部。
- 需要保留整页 4K 时，把同批原图放进 ZIP。列出文件名、实际像素和 SHA-256，要求逐张打开，回报题目中未写出的画面细节。
- 原稿优先通过可访问链接或官方附件取回。确实无法下载时，可用带摘要的完整 Base64 传回并校验。长文件编码后约为原体积的 4/3，见 [Base64 编码规则](https://datatracker.ietf.org/doc/html/rfc4648#section-4)。
- ZIP 用来保留原字节。要减少上下文消耗，优先少发无关材料。核对通过后清理本轮临时包，保留获准的原件。

</details>

<a id="verify-evidence"></a>

## 收到答复后，核对三件事

- [ ] **送达**　原会话里有完整问题、附件或链接。保存实际会话链接。
- [ ] **证据**　版本、路径、行号、差异层能对上。按原始字节重算附件摘要。
- [ ] **结果**　关键结论能在同版本复现。分别记录通过项、缺项和推断，意见不一致时由执行端回到原证核实。

[← 安装与连接](installation.md)　·　[打开验收清单 ↗](https://saurick.github.io/codex-collaboration-mcp/#review-git)　·　[故障排查 →](installation.md#limits)
