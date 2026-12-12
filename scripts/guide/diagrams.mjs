import { icons } from "./icons.mjs";

const colors = ["#76baff", "#5bd9c0", "#c4acff", "#ffc57e"];
const path = (d, stroke = "#66829f") => `<path d="${d}" stroke="${stroke}" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
const rect = (x,y,w,h,fill,stroke="none",r=12) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
const label = (x,y,text,size=17,color="#cfdae6",bold=450,align="start") =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${bold}" text-anchor="${align}">${text}</text>`;
const arrow = (x,y,w=40) => path(`M${x} ${y}h${w}m-7-7 7 7-7 7`);
function glyph(name,x,y,color) {
  return `<g transform="translate(${x},${y})">${path(icons[name],color)}</g>`;
}
function figure(title,height,content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 ${height}" width="960" height="${height}" role="img" aria-labelledby="title">
<title id="title">${title}</title>
${rect(1,1,958,height-2,"#161c24","#34414e",16)}
<g font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif">
${content}
</g></svg>
`;
}

// Keep the diagrams self-contained. GitHub's image renderer cannot run page scripts.
function lane(title, steps, note, secondary) {
  const width=(912+30)/steps.length;
  const columns=steps.map(([icon,role,verb,detail],i)=>{
    const x=24+i*width, c=colors[i];
    return [
      rect(x,23,width-30,145,"#202a36","#344457"),
      glyph(icon,x+15,41,c), label(x+49,60,role,17,c,600),
      label(x+16,104,verb,21,"#f1f6fa",680),
      label(x+16,140,detail,16),
      i<steps.length-1?arrow(x+width-24,95,17):"",
    ].join("");
  });
  return figure(title,242,columns.join("\n")+path("M25 187H935","#2d3a4a")+
    glyph("info",26,200,colors[0])+label(62,219,note,17,"#e8eff8",580)+label(928,219,secondary,16,colors[1],580,"end"));
}

function architecture() {
  const rows=[
    ["shield","项目宿主","配置、可读范围、扫描例外、凭据","确定权限"],
    ["stack","公共核心","生成与封存快照、固定版本、校验内容","核对版本"],
    ["tools","只读接口","基础查询、历史、变更对账、可选 GitLab","按需注册"],
  ];
  return figure("宿主、公共核心与只读接口的分工",255,rows.map(([icon,role,detail,goal],i)=>{
    const y=22+76*i,c=colors[i];
    return rect(24,y,202,58,"#202b38","#37475a")+glyph(icon,48,y+17,c)+label(90,y+36,role,19,c,640)
      +arrow(246,y+29,32)+label(304,y+36,detail,18)+rect(788,y+7,144,44,"#202b38")+label(860,y+36,goal,17,c,600,"middle");
  }).join("\n"));
}

export const figures = {
  handoff: lane("一次正式交接，从本地问题到独立取证与复验",[
    ["terminal","本地 Codex","限定问题","授权范围 · 固定版本 · 通过标准"],
    ["chat","网页 Chat","按需查证","定位原文 · 读取补丁 · 标出缺口"],
    ["check","本地 Codex","复现并核对","核实原文 · 补测行为 · 保留链接"],
  ],"首问就带任务，不单发状态消息","同一任务回原会话补证"),
  coverage: lane("检查工作区的索引覆盖",[
    ["list","01  收齐页码","读取索引","逐页保留 receipt"],
    ["file","02  批量取证","查原文与补丁","单次最多 6 段"],
    ["path","03  目录归纳","提交证据路径","包括新增入口"],
    ["check","04  最后对账","核对四项计数","文件 · 补丁 · 块 · 组"],
  ],"覆盖不全时按缺口补读","索引覆盖与行为验证分开记录"),
  connection: lane("本机生成只读快照，通过专属连接送到网页",[
    ["folder","本机来源","限定可读目录","按项目独立配置"],
    ["stack","本机快照","核对 ID 与原文","probe 静默试读"],
    ["link","专用隧道","核对最近轮询","每个来源单独绑定"],
    ["chat","网页 Chat","按同一版本取证","读回路径与摘要"],
  ],"本机检查通过后，再检查网页端实际读取","纯对话跳过文件接入"),
  embedding: architecture(),
};
