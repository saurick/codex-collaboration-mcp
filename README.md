# Codex × ChatGPT

<a id="start"></a>

<a href="https://saurick.github.io/codex-collaboration-mcp/">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/overview-mobile.svg">
    <img src="docs/overview.svg" alt="Codex 通过内置接口读会话，按需用网页发送。ChatGPT 按授权查证，Codex 在本地复验。打开交互指南">
  </picture>
</a>

| [纯对话](https://saurick.github.io/codex-collaboration-mcp/#start-chat) | [文件夹](https://saurick.github.io/codex-collaboration-mcp/#start-folder) | [Git 仓库](https://saurick.github.io/codex-collaboration-mcp/#start-git) |
| :---: | :---: | :---: |
| 讨论方案 | 核对原文 | 评审改动 |

**[交互指南 ↗](https://saurick.github.io/codex-collaboration-mcp/)** · [安装](https://saurick.github.io/codex-collaboration-mcp/#install-chat) · [收发](https://saurick.github.io/codex-collaboration-mcp/#collaborate-chat) · [验收](https://saurick.github.io/codex-collaboration-mcp/#review-git) · [离线](https://github.com/saurick/codex-collaboration-mcp/raw/refs/heads/main/docs/guide.html)

> 文件只读，按授权路径生成快照。凭据、日志和测试计划留在本机。

按[协作规则](plugin/skills/chat-collaboration/SKILL.md)，ChatGPT 独立比较方案、找反例并核对验收证据，Codex 负责实施和复验。每次发送先核本轮授权或用户明确给予的项目预授权。安装插件不会授权外发。仅限普通 Chat 时，发送前必须确认同一会话 `isWork=false`。

<details>
<summary>插件与源码</summary>

`codex-collaboration@collaboration-tools` · [接入](plugin/skills/collaboration-setup/SKILL.md) · [协作](plugin/skills/chat-collaboration/SKILL.md) · [项目集成](https://saurick.github.io/codex-collaboration-mcp/#embed-git)

```sh
npm ci --ignore-scripts
npm test
node scripts/build-guide.mjs --check
# DOCS_TEST_ROOT 指向安装 Playwright Chromium 的项目根目录
node scripts/check-docs.mjs
```

编辑 [指南源文件](https://github.com/saurick/codex-collaboration-mcp/tree/main/scripts/guide) 后运行 `node scripts/build-guide.mjs`。Pages 从 `main/docs` 发布。

</details>
