import { icons } from "./icons.mjs";

// GitHub 以静态图片展示 SVG。两种排版共用步骤、示例和无障碍说明。
const ink = "#f5f9ff", muted = "#c1d1e6", blue = "#93caff", mint = "#6ce6c4";
const violet = "#d0b6ff", amber = "#ffd196", edge = "#354b65";
const label = (x, y, text, size, fill = ink, weight = 500) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}">${text}</text>`;
const box = (x, y, w, h, fill, stroke = "none", radius = 12) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}"/>`;
const line = (d, color, width = 2) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const glyph = (key, x, y, color) =>
  `<g transform="translate(${x} ${y})">${line(icons[key], color)}</g>`;

function figure(width, height, title, desc, content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
<title id="title">${title}</title>
<desc id="desc">${desc}</desc>
<defs>
  <linearGradient id="bg" x2="1" y2="0.6"><stop stop-color="#122640"/><stop offset="1" stop-color="#0d1727"/></linearGradient>
</defs>
${box(0, 0, width, height, "url(#bg)", "none", 18)}
<g font-family="system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif">
${content}
</g></svg>
`;
}

const steps = [
  ["terminal", "Codex", "核对授权，提出问题", blue],
  ["search", "ChatGPT", "寻找反例，引用证据", mint],
  ["check", "Codex", "本地复现，修正后复测", blue],
];
function workflow(narrow) {
  const nodes = steps.map(([icon, who, task, color], i) => {
    const x = narrow ? 34 : 162 + 288 * i;
    const y = narrow ? 40 + 76 * i : 57;
    const arrow = narrow ? "M0 26v24m-5-6 5 6 5-6" : "M36 0h216m-8-7 8 7-8 7";
    return `<g transform="translate(${x} ${y})" text-anchor="${narrow ? "start" : "middle"}">
    ${i < steps.length - 1 ? line(arrow, "#819fbe") : ""}${box(narrow ? -20 : -26, narrow ? -20 : -26, narrow ? 40 : 52, narrow ? 40 : 52, "#203651", color, 14)}
    ${glyph(icon, -12, -12, color)}
    ${label(narrow ? 38 : 0, narrow ? -3 : 68, who, narrow ? 19 : 28, color, 700)}
    ${label(narrow ? 38 : 0, narrow ? 21 : 104, task, narrow ? 17 : 22)}
  </g>`;
  }).join("\n");
  const extra = narrow
    ? box(12, 238, 312, 84, "#252641") + glyph("lock", 24, 251, violet) +
      label(58, 271, "查文件时才接入只读 MCP", 17, violet, 650) +
      label(26, 302, "ChatGPT 只查获准的快照内容", 16, muted)
    : box(28, 212, 844, 66, "#252641", "#484766") +
      line("M450 212v-30m-6 7 6-7 6 7", violet) + glyph("lock", 55, 233, violet) +
      label(94, 253, "查文件时才接入只读 MCP", 22, violet, 650) +
      label(489, 253, "ChatGPT 只查获准的快照内容", 22, muted);
  return figure(narrow ? 336 : 900, narrow ? 334 : 304, "从提问到复验",
    "Codex 确认授权，ChatGPT 独立查证，Codex 在本地复验。纯对话无需 MCP。", nodes + extra);
}

function example(narrow) {
  const width = narrow ? 336 : 900;
  const code = ["try {", "  await save()", "} finally {", "  form.reset()", "}"];
  const rows = code.map((text, i) => {
    const y = (narrow ? 83 : 102) + i * (narrow ? 26 : 35);
    const focus = i === 3;
    return (focus ? box(12, y - (narrow ? 19 : 25), narrow ? 312 : 408, narrow ? 26 : 35, "#4b342c", "none", 5) : "") +
      label(26, y, 39 + i, narrow ? 15 : 19, focus ? amber : "#99afc9") +
      label((narrow ? 64 : 84) + (text.length - text.trimStart().length) * (narrow ? 10 : 13),
        y, text.trimStart(), narrow ? 17 : 22, focus ? amber : ink);
  }).join("\n");
  const results = [
    ["close", "当前行为", "输入被清空", amber, "#412f2c"],
    ["tick", "预期行为", "保留输入，可重试", mint, "#123c3b"],
  ].map(([icon, heading, result, color, bg], i) => {
    const y = (narrow ? 273 : 112) + i * (narrow ? 66 : 85);
    return box(-5, y - 30, narrow ? 312 : 400, narrow ? 56 : 72, bg) +
      glyph(icon, 5, y - (narrow ? 14 : 6), color) +
      label(38, y + (narrow ? 4 : 13), heading, narrow ? 16 : 20, color, 650) +
      label(narrow ? 130 : 179, y + (narrow ? 4 : 13), result, narrow ? 16 : 21);
  }).join("\n");
  return figure(width, narrow ? 382 : 272, "示例：保存失败后，输入还在吗？",
    "示意代码在 finally 中重置表单。请求失败也会清空输入，违背保留输入供重试的要求。",
    glyph("file", 22, narrow ? 14 : 22, blue) +
    label(56, narrow ? 33 : 42, "src/save.js", narrow ? 18 : 22, blue, 640) +
    label(narrow ? 204 : 252, narrow ? 33 : 42, "未暂存 · 示例", narrow ? 16 : 20, muted) +
    line(narrow ? "M18 51H318" : "M20 62H412M434 24V248", edge, 1) +
    `<g font-family="ui-monospace, Menlo, Consolas, monospace">${rows}</g>
    <g transform="translate(${narrow ? 17 : 479} 0)">
      ${label(0, narrow ? 228 : 51, "当保存请求失败时", narrow ? 19 : 24, ink, 650)}
      ${results}
    </g>`);
}

// 原文和工作区差异来自快照，历史查询由本机 Git 按快照基线另行读取。
function architecture(narrow) {
  const size = narrow ? 16 : 20;
  const sources = [
    ["普通目录", "或 Git 仓库", "Git 提交历史", ink],
    ["文件快照", "扫描后封存", "原文与差异", blue],
  ].map(([title, note, data, color], index) => {
    const x = narrow ? 82 + index * 172 : 118;
    const y = narrow ? 85 : 110 + index * 126;
    return [
      box(x - (narrow ? 62 : 84), y - (narrow ? 33 : 41), narrow ? 124 : 168, narrow ? 66 : 82, "#203651"),
      label(x, y - 7, title, size + 1, color, 650),
      label(x, y + (narrow ? 19 : 24), note, size, muted),
      narrow ? line(`M${x - 51} 122v52m-6-6 6 6 6-6`, blue)
        : line(`M210 ${y + 13}h124m-7-7 7 7-7 7`, blue),
      label(narrow ? x + 12 : 272, narrow ? 155 : y - 5, data, size, muted),
    ].join("\n");
  }).join("\n");

  const local = narrow
    ? box(8, 8, 320, 242, "#14263d", edge, 16) +
      label(40, 39, "本机", 18, blue, 700) + label(229, 39, "只采集获准路径", size, muted) +
      line("M151 85h34m-6-6 6 6-6 6", blue) +
      box(20, 180, 296, 60, "#292940", "#655785") + glyph("lock", 44, 198, violet) +
      label(184, 217, "只读 MCP · 核对快照 ID", 17, violet, 700)
    : box(18, 18, 509, 277, "#14263d", edge, 16) +
      label(60, 53, "本机", 22, blue, 700) + label(416, 53, "只采集获准路径", size, muted) +
      line("M118 157v32m-6-6 6 6 6-6", blue) +
      box(342, 69, 169, 208, "#292940", "#655785") + glyph("lock", 414, 111, violet) +
      label(426, 175, "只读 MCP 服务", 21, violet, 700) + label(426, 210, "核对快照 ID", size, muted);

  const connection = narrow
    ? line("M112 334V260m-6 6 6-6 6 6", mint) +
      line("M224 260v74m-6-6 6 6 6-6", blue) +
      label(60, 304, "发起查询", size, mint) + label(276, 304, "返回结果", size, blue) +
      label(168, 304, "专用隧道", size, ink, 650) +
      box(20, 342, 296, 74, "#123c3b") +
      label(168, 372, "ChatGPT", 22, mint, 700) + label(168, 400, "引用原文与行号", size)
    : line("M700 123H519m7-7-7 7 7 7", mint) +
      line("M519 249H700m-7-7 7 7-7 7", blue) +
      label(615, 106, "发起查询", size, mint) + label(615, 232, "返回结果", size, blue) +
      label(615, 175, "专用隧道", 22, ink, 650) +
      box(708, 69, 174, 208, "#123c3b") + glyph("search", 783, 111, mint) +
      label(795, 175, "ChatGPT", 26, mint, 700) + label(795, 210, "引用原文与行号", size);

  return figure(narrow ? 336 : 900, narrow ? 428 : 313, "ChatGPT 如何查阅本机文件",
    "本机按授权路径生成快照。只读 MCP 从快照读文件，另按基线查询 Git 历史。ChatGPT 经专用隧道发起查询并接收结果。",
    `<g text-anchor="middle">\n${local}\n${sources}\n${connection}\n</g>`);
}

export const overview = workflow(false);
export const mobile = workflow(true);
export const review = example(false);
export const reviewMobile = example(true);
export const flow = architecture(false);
export const flowMobile = architecture(true);
