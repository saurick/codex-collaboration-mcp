import { icons } from "./icons.mjs";

// GitHub 的图片不能执行脚本。用可访问的 SVG 标出读写方向和文件边界。
const blue = "#86c5ff", mint = "#66e3c1", lilac = "#cfb7ff", ink = "#f5f8ff";
const label = (x, y, text, size, fill = ink, weight = 570) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}">${text}</text>`;
function glyph(key, x, y, stroke) {
  return `<path d="${icons[key]}" transform="translate(${x} ${y})" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
}
function endpoint(x, key, name, task, color) {
  return `<rect x="${x-106}" y="34" width="212" height="178" rx="22" fill="#1c2b3f" stroke="#40526a"/>
  <rect x="${x-25}" y="55" width="50" height="50" rx="15" fill="${color}" fill-opacity=".12"/>
  ${glyph(key,x-12,68,color)}
  ${label(x,144,name,28,ink,710)}
  ${label(x,182,task,20,color)}`;
}
export const overview = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="306" viewBox="0 0 960 306" role="img" aria-labelledby="title desc">
<title id="title">Codex 与 ChatGPT 如何协作</title>
<desc id="desc">Codex 核对目标后发问，通过内置会话接口读回 ChatGPT 的答复。需要时用官方网页选择档位或上传附件。只读 MCP 可选。</desc>
<defs>
  <linearGradient id="surface" x2="1" y2="1"><stop stop-color="#101b2c"/><stop offset="1" stop-color="#121c27"/></linearGradient>
  <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#698aa5" opacity=".21"/></pattern>
</defs>
<rect width="960" height="306" rx="22" fill="url(#surface)"/>
<rect width="960" height="246" rx="22" fill="url(#dots)"/>
<g text-anchor="middle" font-family="system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif">
  ${endpoint(144,"terminal","Codex","准备问题 · 本地复验",blue)}
  ${endpoint(816,"chat","ChatGPT","独立查证 · 返回依据",mint)}
  <g fill="none" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">
    <path stroke="${blue}" d="M274 94H686m-10-8 10 8-10 8"/>
    <path stroke="${mint}" d="M686 151H274m10-8-10 8 10 8"/>
  </g>
  ${label(480,73,"发问 · 核对目标与授权",23,blue,660)}
  ${label(480,130,"档位、附件和应用按需用网页",18,"#c0d1e6",470)}
  ${label(480,191,"读回 · 内置接口核对原回复",23,mint,660)}
  <path d="M40 239H920" stroke="#39475a"/>
  ${glyph("lock",78,259,lilac)}
  ${label(270,279,"按需连接只读 MCP",21,lilac,660)}
  ${label(654,279,"仅共享授权快照中的文件、差异和历史",20,"#d1dceb",490)}
</g></svg>
`;

export const mobile = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="244" viewBox="0 0 360 244" role="img" aria-labelledby="title">
<title id="title">Codex 协作时选择哪个入口</title>
<rect width="360" height="244" rx="16" fill="#121d2c"/>
<g text-anchor="middle" font-family="system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif">
  ${label(77,39,"Codex",21,blue,700)}
  ${label(280,39,"ChatGPT",21,mint,700)}
  ${label(77,67,"提问 · 本地复验",15)}
  ${label(280,67,"查证 · 返回依据",15)}
  <path d="M143 34H217m-6-6 6 6-6 6" stroke="${blue}" stroke-width="2" fill="none"/>
  <path d="M217 54H143m6-6-6 6 6 6" stroke="${mint}" stroke-width="2" fill="none"/>
  ${[["terminal","内置接口","查会话、读回复、改名",blue],["monitor","官方网页","按需选档位、传附件",mint],["lock","只读 MCP","按授权查文件与改动",lilac]]
    .map(([i,way,task,color],n)=>{
      const y=88+48*n;
      return `<path d="M16 ${y}H344" stroke="#344459"/>`+
        glyph(i,19,y+12,color)+label(91,y+30,way,16,color,640)+label(245,y+30,task,15);
    }).join("")}
</g></svg>
`;
