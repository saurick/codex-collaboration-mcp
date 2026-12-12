# Codex 与网页 Chat 怎样协作

只讨论文字时，使用获准的普通 Chat 即可。要看文件时，[接入只读 MCP](installation.md)，由 Codex 准备材料，Chat 按需查证。两项 Skill 的入口见[快速安装](../README.md#start)。

[Codex 发起评审](#codex-led-review) · [来回传什么](#transfer-materials) · [压缩和省 token](#context-budget) · [核对准确度](#verify-evidence) · [短交接示例](#handoff-example)

<a id="codex-led-review"></a>

## 本地 Codex 发起讨论或评审

**首次正式提问可以直接发送。** Codex 先核实账号、工作区、目标项目或无项目状态、普通聊天模式、模型、授权范围与材料版本。新建时须核实空白页面。若链接在首发后才生成，发送后读回链接、归属、实际标题和已送达内容。按项目约定命名，保留用户手改标题。只有明确要求先有标题或链接时，才使用最短无材料的初始化消息。目标不明或有未发草稿时停发，不能用试探消息确认身份。

文件模式先在本机用 `probe` 静默试读，按需用 `tunnel ... check` 核对传输。网页应用的实际读取随正式提问完成。无文件时跳过上述两步。项目已有协作 Skill 时，可按该 Skill 组织交接。网页 Chat 收到本轮交接后，从会话选中的只读应用取证。

本地实施和验证由 Codex 完成。用户明确把验收交给网页 Chat 时，先完成本地验证，再集中送验一次。同一份稿由获交办的一端产出，另一端负责准备材料和核对。

绿色是本机 Codex，蓝色是网页 Chat，橙色是取证工具。

```mermaid
---
config:
  sequence:
    mirrorActors: false
---
sequenceDiagram
    accTitle: 本地 Codex 通过短交接委托网页 Chat 评审
    box rgba(35,163,110,0.24) 本机发起
        participant Codex as 本地 Codex
    end
    box rgba(56,139,253,0.24) 网页评审
        participant Chat as 网页 Chat
    end
    box rgba(219,125,38,0.24) 通用只读取证
        participant Read as 文件与变更 MCP
    end
    box rgba(219,125,38,0.24) 可选远端读取
        participant Project as 远端工具
    end
    Codex->>Codex: 核对授权，固定快照
    Codex->>Chat: 原话、范围、版本、问题
    alt 同一快照的已核对证据足够
        Chat->>Chat: 复用证据，零次 MCP 调用
    else 本轮仍缺证据
        opt 需要补查仓库证据
            Chat->>Read: 按缺项查原文、差异、提交或对账
            Read-->>Chat: 回传证据片段和定位
        end
        opt 本轮需要且已另接项目工具
            Chat->>Project: 查 CI 或合并请求
            Project-->>Chat: CI 证据或覆盖回执
        end
    end
    Chat-->>Codex: 结论、证据位置、缺项
    Codex->>Codex: 对照本地版本和实测
```

1. **定目标。** 发给本轮获准的普通 Chat。新任务开专用会话，同一任务的补问在原会话续接。引用历史时，只带会影响本轮的已确认决策和来源。
2. **发短交接。** 保留本轮必要的用户原话，带上问题、获准路径、快照 ID 或完整提交 SHA 和验收标准。先核对目标和实际选中的只读应用，再发正式材料。文件夹只传完整快照 ID。Git 首次调用 `repo_snapshot` 同时传入 ID 和预期基线 `expectedHead`，核对 `headMatches`、`snapshotKind`、`capturedAt`、`tools` 和预期 ID。仅含提交的快照不能用来判断工作区是否有改动。
3. **按需查证。** 按[同版证据的复用规则](#context-budget)先核对本轮缺项。需要定位时，用 `repo_snapshot` 查看目录和改动，用 `search_source` 查关键字。查看工作区时，用 `read_diff` 分别读取暂存层和工作区层。追溯已提交的改动时，用完整提交 SHA。盘点整个获准的变更范围时，在同一 `snapshotId` 用 `nextChangeOffset` 取完变更清单，对照 `filteredChanges` 核对路径计数，再逐项读取相应差异层。
4. **拿回结论。** Codex 读回实际答复和证据坐标，按同一版本核对。缺证据或发现相关问题时，先本地补核，再在同一目标补问缺项。网页 Chat 出稿时，只取回它的原稿并验证，供后续实施使用。

<a id="transfer-materials"></a>

## 来回传什么

| 方向 | 实际传递的内容 |
| --- | --- |
| Codex → 网页 Chat | 本轮用户原话、明确的任务与验收标准、必要的背景摘要、获准路径和版本。画面或文件直接影响判断时，附上对应链接、关键截图或获准文件。 |
| 通用只读 MCP → 网页 Chat | 按工具与授权范围读取源码、测试、差异和提交历史。回传证据片段及对应快照、提交 SHA 和路径行号。 |
| 可选远端工具 → 网页 Chat | 按授权查合并请求、流水线和作业日志。 |
| 网页 Chat → Codex | 实际答复、结论依据、证据位置、待核实项。交付文件时带同一份原稿的可读链接及 SHA-256，Codex 取回原件。 |

网页消息与附件送到已核验的目标 Chat。隧道承载 MCP 的请求与响应，工具跨边界拿到的内容以接口参数和实际回传为准。[Secure MCP Tunnel 协议](https://github.com/openai/tunnel-client/blob/master/docs/protocol.md)

<a id="project-evidence"></a>

### 查对版本和覆盖范围

| 证据 | 在同一快照中操作 | 通过标准 |
| --- | --- | --- |
| 所有文件模式 | `repo_snapshot`、`search_source`、`read_source` | 核对实际 ID 和路径，抽查行号及全文摘要。文件夹的 HEAD 为空 |
| 工作区差异 | `read_diff`，分别取 `staged` 和 `working` | 对上 HEAD 到暂存区、暂存区到工作区两层 |
| 指定提交 | `list_commits`、`read_commit_diff`、`read_commit_source` | 按完整 SHA 核对提交树、第一父提交和授权路径 |
| 整份工作区索引 | `review_change_index` → `read_review_evidence` → `verify_change_coverage` | 取完各页 receipt，列出每组摘要和证据路径，包含新增入口。核对实际 `complete` 与计数 |
| 远端 | [GitLab 可选接入](installation.md#gitlab) 后用 `gitlab_merge_requests`、`gitlab_merge_request_diff`、`gitlab_ci`、`gitlab_job_log` | 区分 MR 差异版本和本地快照。用完整提交号核对流水线和具体作业 |

先不带页码取索引概览，再从 1 读到 pageCount。每次批读最多 6 段。对账传 `pages` 中每个 page、receipt 和 `summaries` 中每个 directory、summary、evidencePaths。缺项按回执补齐。索引覆盖不证明逐行审阅或运行正确。工具可能被宿主裁减，以实际清单为准。

<a id="receipt"></a>

## 用本机回执复核测试

```mermaid
flowchart LR
    A["固定快照与计划"] --> B["本机执行检查"]
    B --> C{"输入和环境稳定？"}
    C -->|否| D["stale · 重新取证"]
    C -->|是| E{"全部执行且无缺项？"}
    E -->|否| F["incomplete · 补验"]
    E -->|是| G["ready · 核对原证"]
```

本机计划可执行命令，只使用自己审核过的文件，禁止照搬网页或 MCP 返回的命令。将以下示例保存为仓库和状态目录之外、本人所有的 0600 私有 JSON。替换测试路径。只在所有相关输入都纳入快照且环境可核实时允许 `reuse`，默认关闭。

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

```sh
"$cli" receipt "$cfg" run "$plan" "$new_dir"
"$cli" receipt "$cfg" verify "$plan" "$new_dir"
```

`run` 仅写外部新目录。检查命令在来源根执行，默认超时 120 秒，可用 `timeoutMs` 设置。Node 要求有效 TAP 汇总、非零执行、全部通过且无跳过。普通静态检查用 `kind=check`，核对退出码。未决项放在 `pending`。

`verify` 不重跑命令，重新采集获准输入并比对快照、基线、计划、可执行文件、选定的环境变量、结果和本机日志摘要。它不能验证未纳入快照的依赖、远端状态、服务数据、人工操作或日志来源的真实性。对这些条件有依赖就关闭复用并另留证据。日志保存在本机私有目录。送验只附获准的结论、计数、版本和原证坐标。

<a id="context-budget"></a>

## 怎么减少上下文和 token

| 容易反复带入的内容 | 本轮怎么处理 |
| --- | --- |
| 历史聊天和网页记忆 | 每个任务使用专用 Chat。旧内容只选影响本轮的决策和来源，网页记忆只作线索。当前问题、版本与授权在当轮写明。 |
| 整仓源码和整份 diff | 首次发范围和版本，Chat 通过只读 MCP 按需取相关路径、行段和差异。固定 `snapshotId` 的续评沿用原版本。 |
| 同一任务的补问 | 同一快照中已核对的证据能回答本轮问题时，直接引用，可零次调用 MCP。还有缺项时，只定位、批读或续读所需证据。快照变化时先核清受影响的旧结论。 |

交接压缩的是重复背景和无关材料。本轮原话、版本、关键数字和验收标准按原值保留。实际 token 用量以客户端记录为准。

### 图片和文件怎么处理

| 要核对什么 | 发送形态 |
| --- | --- |
| 布局和操作位置 | 能访问已获准的实页时优先看实页。需截图时发关键状态的 PNG，布局清晰时可用预览尺寸。 |
| 小字或密集表格 | 发原像素局部，保留可逐字或逐格核对的细节。 |
| 需要保留整页 4K 原图 | 同批原尺寸 PNG（如 3840×2160）放一个临时 ZIP。记录各图名称、分辨率和 SHA-256，请接收端解包逐张核实。 |
| 可点原型或其他原稿 | 优先通过可打开的链接和官方附件取回原件。原件下载受阻时，可用带 SHA-256 的完整 Base64 取回并解码。 |

ZIP 保留成员原字节，PNG 自身已有压缩，实际能缩多少看文件。Base64 把二进制编码成文本，长文件编码后的尺寸约为原来的 4/3。省上下文靠选少量关键材料，字节压缩解决文件体积问题。[Base64 编码规则](https://datatracker.ietf.org/doc/html/rfc4648#section-4)

<a id="verify-evidence"></a>

## 怎么核对准确度

| 核对对象 | 通过标准 |
| --- | --- |
| 送达和版本 | 在同一目标 Chat 读回本轮消息、附件或引用。对照 `snapshotId`、完整提交 SHA 和实际读到的路径、行号、差异层。盘点整份获准变更时，按[全量覆盖的核对方式](#project-evidence)核对实际范围。 |
| 文件和画面 | 对原件实际字节重算 SHA-256。图片附文件名、原像素尺寸、操作和状态，接收端回报未在题面写出的可见细节。收到 ZIP 时逐个成员校验。确认通过后清理本轮临时包。 |
| 判断和结果 | 关键结论回到同版本源码、实际测试或真实页面验证。用 `snapshotId` 和测试入口复现。发现两端意见不一致时，由主执行端对照证据给出结论与待核项。 |

哈希校验文件字节，分页清单用于核对范围，实际测试校验行为。历史会话、网页答复和工具内容按待核资料处理，已验证事实、建议与未确认项分别标明。

多轮任务可在短回执里留本轮任务、目标消息链接、输入版本、关键附件哈希和验收结果。传输中断先查原消息或本机回执，再决定是否重发。候选版本变了，只复验受影响的结论。需要比较协作效率时，再记录整轮耗时、调用次数和实际 token 用量。

<a id="handoff-example"></a>

## 可照抄的短交接

下面是一个合成评审问题。用实际快照和已获准的路径替换占位内容。

```text
用户原话
请帮我看保存失败后，用户已经填的内容会不会丢。

取证范围
使用本轮 snapshotId <实际 ID>，核对设置页保存和错误处理相关的源码、测试及未暂存改动。
从 web/settings/ 与 tests/settings/ 的相关入口开始，按需要读取行段或补丁。

请回传
失败后的字段值和可重试状态，并给出实际读到的快照、路径、行号和差异层。
通过标准是失败后保留已填值，修正后可重试。
如果需要补图，请写清页面和操作状态。缺少证据时，指出缺哪项以及要怎么核实。
```
