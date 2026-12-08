# Codex Collaboration MCP

在普通网页 Chat 里启动一轮本机 Codex 隔离测试，按进度游标查看新增状态，完成后取回经核对的结果。测试任务固定为读取三项随机生成的数量并求和。

[运行一轮](#quick-start) · [网页 Chat 启动本机时序](#lab-sequence) · [本地 Codex 委托网页时序](docs/collaboration.md#codex-led-review) · [交接、压缩与核验](#handoff-checks) · [核对测试结果](#verification)

| 你要做什么 | 从哪里发起 |
| --- | --- |
| 验证网页 Chat 能否启动本机 Codex 并取回结果 | 网页 Chat 选中接入本仓库的自定义 MCP 应用。应用通过隧道调用启动、进度和结果工具。 |
| 请网页 Chat 看代码、讨论或验收 | 本地 Codex 用项目 Skill 组织短交接。网页 Chat 按需调用该项目的只读 MCP 查证。[看评审时序和交接示例](docs/collaboration.md#codex-led-review) |

<a id="handoff-checks"></a>

## 交接、压缩与核验

在项目评审里，Codex 发本轮原话、范围、版本和验收标准。网页 Chat 按需通过项目只读 MCP 取源码与差异，回传结论、证据位置和待核项。出稿时带同一份原稿的链接与 SHA-256。本仓库的隔离测试插件则交换工具参数、增量进度和经核对的合成结果。

- **减少上下文。** 历史只带影响本轮的决定，续问只补新增内容。截图按任务选预览或原像素局部。需要整页 4K 保真时将原尺寸 PNG 打成 ZIP，保留成员原字节。
- **核对准确度。** 先对上快照、路径和行号，再核对附件哈希、像素和可见细节。关键结论回到同版本源码、实际页面或测试验收。
- **断点续接。** 同一轮保留目标消息链接、输入版本和核验结果。送达不明时先查原消息或本机回执，再决定是否重发。

[来回传什么](docs/collaboration.md#transfer-materials) · [压缩和省 token](docs/collaboration.md#context-budget) · [核验标准与短回执](docs/collaboration.md#verify-evidence)

<a id="quick-start"></a>

## 运行一轮

准备 Node.js 22 或更新版本，以及已通过 ChatGPT 登录的官方 Codex CLI。原生会话与沙箱在 macOS 配合 Codex CLI `0.174.0` 验证过。

1. 下载源码，安装依赖并验证，再生成本轮的私有测试目录。

   ```sh
   git clone https://github.com/saurick/codex-collaboration-mcp.git
   cd codex-collaboration-mcp
   npm ci --ignore-scripts
   npm test

   repo="$(pwd -P)"
   lab_parent="$(mktemp -d "${TMPDIR:-/tmp}/codex-collaboration.XXXXXXXX")"
   lab="$(cd "$lab_parent" && pwd -P)/round"
   node_bin="$(command -v node)"
   codex_bin="$(command -v codex)"
   node prepare.mjs "$lab"
   ```

2. 创建连接到自己 ChatGPT 工作区的隧道，安装 `tunnel-client`，从本机环境变量提供运行凭据。配置本机 stdio profile 时，把下面的命令和实际路径填入 MCP 启动命令。 [创建隧道与配置客户端](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels#set-up-tunnel-client)

   ```sh
   "$node_bin" "$repo/server.mjs" "$lab" "$codex_bin"
   ```

3. 启动 `tunnel-client`，在本机管理页核对隧道已就绪并连接。把它添加成该工作区的自定义应用，再在普通网页 Chat 里选中应用，发出一轮合成测试请求。 [从 ChatGPT 连接隧道](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels#connect-from-chatgpt)

   > 启动一轮本机 Codex 隔离测试，按游标查看进度。完成后读取核对过的结果，把状态、会话 ID 和合计告诉我。

<a id="lab-sequence"></a>

## 从网页 Chat 到本机 Codex

普通 Chat 通过选中的应用调用工具。OpenAI 托管隧道把请求交给本机 `tunnel-client`，后者用 stdio 访问这个 MCP 服务。

蓝色是网页 Chat，橙色是 MCP，绿色是本机 Codex。

```mermaid
---
config:
  sequence:
    mirrorActors: false
---
sequenceDiagram
    accTitle: 网页 Chat 启动并核对一轮本机 Codex 测试
    box rgba(56,139,253,0.24) 网页发起
        participant Chat as 网页 Chat
    end
    box rgba(219,125,38,0.24) 工具转发
        participant MCP as 本机协作 MCP
    end
    box rgba(35,163,110,0.24) 本机执行
        participant Codex as Codex App Server
    end
    Chat->>MCP: start_codex_lab
    MCP->>Codex: 校验权限，启动一轮
    MCP-->>Chat: 状态和 cursor
    loop 查进度至终态或待核状态
        Codex-->>MCP: 原生阶段和回合结果
        Chat->>MCP: observe_codex_lab(cursor)
        MCP-->>Chat: 新增阶段和新 cursor
    end
    opt 已核对完成
        Chat->>MCP: read_codex_lab_result
        MCP-->>Chat: 已验证结果
    end
```

<a id="mcp-tools"></a>

## 三个 MCP 工具

| 工具 | 使用时机 | 返回内容 |
| --- | --- | --- |
| `start_codex_lab` | 用户交办后启动一轮 | 状态、进度游标和已取得的原生会话标识。重复调用读取同一轮。 |
| `observe_codex_lab` | 等待原生会话与回合推进 | 用上次返回的 `cursor` 续读新增进度。需要完整历史时省略 `cursor`。追平且仍在运行时，可用 `waitSeconds` 等待最多 12 秒。 |
| `read_codex_lab_result` | 读取本轮状态，在 `completed` 后取回已验证数据 | 状态、会话与回合标识，以及验证通过时的 `result`。 |

`events: []` 表示本次读取期间没有新增阶段。遇到 `CURSOR_MISMATCH` 时，省略游标重新读取完整进度。遇到 `unknown` 时，先在本机核对原生会话和回执。启动位会保留，用新测试目录才能开启另一轮。

启动工具使用固定任务，进度只回传阶段，完成后取一次结果。网页 Chat 开场只需发出本轮委托。代码评审如何限定版本、按需取证和续问，见[协作与上下文指南](docs/collaboration.md#context-budget)。

<a id="verification"></a>

## 核对结果

MCP 同时核对原生回合的完成状态、读文件命令的退出码和输出字节，以及最终 JSON 的挑战码、行数和合计。全部相符才返回 `completed` 和 `result`。

| 本机证据 | 核对内容 |
| --- | --- |
| `$lab/project/fixture.json` | 本轮的挑战码和三项随机数量。 |
| `$lab/receipt.json` | 本轮真实会话和回合标识、已观察到的阶段与经核对的结果。 |
| Codex 原生会话 | 按回执里的会话 ID 找到对应回合，确认它实际读了本轮文件。 |

网页 Chat 返回的结果可以直接和回执对账。下面展示三项数量为 `12`、`24` 和 `36` 时的 `result`。

```json
{
  "labCode": "LAB-0123456789ab",
  "rows": 3,
  "total": 72
}
```

<a id="scope"></a>

## 隔离范围

- 每个私有测试目录对应一个原生 Codex 会话和一个回合。持久化的 `start.claim` 保留独占启动位，隧道重连后沿用原回执。
- 工具输入限定为启动、进度游标和短等待。Codex 的命令运行在只读沙箱，允许访问合成测试项目和最小运行依赖，命令网络关闭。开始回合前会核对生效的权限配置。
- 原生 App Server 的继承 MCP、插件、浏览器、电脑操作、记忆、hooks、子代理和审批都关闭。测试数据、回执和隧道凭据留在本机的仓库外目录。

`npm test` 覆盖单轮并发启动、文件与路径约束、跨会话事件过滤、游标续读及结果校验。实际运行时按上面的步骤核对原生会话与 Chat 返回值。 [Codex App Server 协议](https://learn.chatgpt.com/docs/app-server)
