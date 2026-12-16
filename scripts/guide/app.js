"use strict";
const get = id => document.getElementById(id);
const {icons, snippets, modules, version} = JSON.parse(get("content").textContent);
const modes = {chat:"纯对话", folder:"普通文件夹", git:"Git 仓库"};
const sections = {
  "开始使用":["start","install","check"],
  "日常协作":["collaborate","snapshots","review","tools"],
  "维护与集成":["maintain","embed","faq"],
};
const topics = {
  start:["快速接入","home",start,"复制请求 · 选择场景"],
  install:["安装与连接","download",install,"插件 · CLI · init · 隧道 · 平台"],
  check:["连接检查","pulse",check,"doctor · probe · sourceRead · headMatches"],
  collaborate:["会话与协作","send",collaborate,"收发 · 接口 · 截断 · 附件 · 交接"],
  snapshots:["快照与版本","stack",snapshots,"snapshot · 固定 · 撤销 · committed · 查看器"],
  review:["评审与验收","check",review,"覆盖 · receipt · 测试回执 · 复用"],
  tools:["工具速查","tools",tools,"源码 · 搜索 · 差异 · GitLab · CI"],
  maintain:["升级与移除","cycle",maintain,"卸载 · 回退 · 自启动 · 服务"],
  embed:["项目集成","code",embed,"SDK · 公共核心 · 模块 · 嵌入"],
  faq:["常见问题","help",faq,"排错 · 权限 · 限制 · 恢复"],
};
const order=Object.values(sections).flat();
const scene = {
  git:{
    source:"Git 仓库", count:10, title:"评审代码改动", area:"示例只读 src 和 tests。快照可含未跟踪文件和历史。GitLab 单独授权。",
    flow:[["git","选定路径","src · tests","install"],["stack","固定快照","快照 ID + HEAD","snapshots"],["chat","请 Chat 复核","原文 · 补丁 · 提交","collaborate"],["check","本地复验","复现问题，核对测试","review"]],
    steps:[["固定版本","核对快照 ID、HEAD 和排除清单"],["试读原文","比对同一文件的路径、行号与摘要"],["核对变更","分开看暂存区、工作区与历史"]],
    verify:"ready=true，sourceRead=true，headMatches=true。\n\n网页 Chat 读回同一快照、完整提交、文件和差异层。\n\n全量评审还需要 complete=true，索引计数对齐，另附实际行为证据。",
  },
  folder:{
    source:"普通目录", count:3, title:"一起核对文档", area:"示例只读 notes 内的文本。无 Git 忽略规则、提交和补丁。",
    flow:[["folder","选定目录","仅共享 notes","install"],["stack","固定快照","ID + 文件列表","snapshots"],["chat","请 Chat 核对","标出原文与行号","collaborate"],["check","回到原件","比对全文摘要","review"]],
    steps:[["确认边界","普通目录不能位于 Git 工作区内"],["核对清单","检查文件列表和排除项"],["核实引用","文件名、行号和全文摘要一致"]],
    verify:"ready=true，sourceRead=true，snapshotKind=folder，head 为空。\n\n目录、搜索和原文三个工具可用。网页返回同一 ID，路径、行号和摘要与本机一致。",
  },
  chat:{
    source:"本轮文字", count:0, title:"讨论一个问题", area:"只发本轮获准文字。无需项目、文件、密钥或隧道。",
    flow:[["edit","提出问题","原话和期望结果","collaborate"],["shield","核实目标","会话模式 · 指定模型","check"],["send","正式提问","只送获准文字","collaborate"],["check","核对答复","读回本轮依据","review"]],
    steps:[["核对目标","账号、聊天模式和指定模型"],["整理问题","首问带上任务，避免试探消息"],["读回原话","核对送达内容及本轮实际答复"]],
    verify:"已核实目标与送达内容。没有采集本机文件，没有启动文件工具。\n\n网页 Chat 返回实际答复。关键结论有获准文字作为依据。",
  },
};
const safe = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const icon = name => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const storage = {
  read(key) { try { return sessionStorage.getItem("collab-guide."+key); } catch { return null; } },
  save(key,value) { try { sessionStorage.setItem("collab-guide."+key,value); } catch { /* Local preferences are optional. */ } },
};
const savedMode=storage.read("mode");
let mode=Object.hasOwn(modes,savedMode) ? savedMode : "git";
let page="start", tab="task", platform=storage.read("platform")==="linux" ? "linux" : "mac";
let timer;
const drafts = new Map();
const checked = new Map();
const href=(target, selected=mode) => `#${target}-${selected}`;
const action=(target,label,selected=mode) => `<a class="text-link" href="${href(target,selected)}">${label}${icon("right")}</a>`;
const panel=(glyph,title,body,tools="",cls="") => `<section class="panel ${cls}"><div class="panel-head"><h2>${icon(glyph)}${title}</h2>${tools}</div>${body}</section>`;
const badge=text=>`<span class="badge">${text}</span>`;
const tip=(heading,body,tone="")=>`<div class="tip ${tone}">${icon(tone==="t-amber"?"shield":"info")}<div><strong>${heading}</strong>${body}</div></div>`;
const facts=rows=>`<dl class="facts">${rows.map(([label,detail])=>`<div class="fact"><dt>${label}</dt><dd>${detail}</dd></div>`).join("")}</dl>`;
const fold=(title,body,open=false)=>`<details${open?" open":""}><summary>${title}</summary><div class="with-gap">${body}</div></details>`;
const button=(text,act,glyph="copy",cls="")=>`<button class="${cls}" data-action="${act}">${icon(glyph)}<span>${text}</span></button>`;
const switches=(label,items,name,value)=>`<div class="tabs" role="group" aria-label="${label}">${Object.entries(items).map(([id,text])=>`<button data-${name}="${id}" aria-pressed="${value===id}">${text}</button>`).join("")}</div>`;
const sample=key=>{
  if (!Object.hasOwn(snippets,key)) throw Error("Missing guide snippet "+key);
  return snippets[key];
};
function block(title,text,prose=false) {
  return `<div class="snippet"><div class="copy-line"><small>${title}</small>${button("复制","copy")}</div><pre class="${prose?"prose":""}">${safe(text)}</pre></div>`;
}
const code=(title,key)=>block(title,sample(key));
function flow(title,items,right="") {
  return panel("path",title,`<div class="track">${items.map(([i,t,detail,link])=>{
    const inside=`<span class="glyph">${icon(i)}</span><span><b>${t}</b><small>${detail}</small></span>`;
    return link ? `<a class="station" href="${href(link)}" title="${detail} · ${topics[link][0]}">${inside}</a>`
      : `<div class="station">${inside}</div>`;
  }).join("")}</div>`,right,"flow");
}

function start() {
  const s=scene[mode];
  const text={
    task:sample("task-"+mode),
    shell:mode==="chat" ? sample("source")+"\n# 核实上方输出后，替换 sha 再继续\n"+sample("plugin")
      : sample("init-"+mode)+"\n\n"+sample("probe-"+mode),
    verify:s.verify,
  };
  const caption={task:"发给 Codex · 发送前核对示例范围", shell:mode==="chat"?"先核对来源，再安装插件":"首次使用 · 先完成安装，设置 cli 和 base",verify:"手动对照实际结果"};
  const tabs=switches("快速接入内容",{task:"示例请求",shell:"接入命令",verify:"通过标准"},"tab",tab);
  const example=`<div class="snippet push"><div class="copy-line"><small>${caption[tab]}</small>
    <button data-action="copy" id="copy" ${tab==="task"?"hidden":""}>${icon("copy")}<span id="copy-label">复制</span></button></div>
    <pre id="example" class="${tab==="shell"?"":"prose"}">${safe(text[tab])}</pre></div>`;
  const go=`<button class="primary" id="onboard" data-action="onboard">${icon("copy")}<span>复制示例给 Codex</span></button>`;
  const count=s.count? s.count+" 个只读工具" : "无需 MCP";
  return flow("协作路径",s.flow,badge(count)) +
    `<div class="duo">${panel("terminal",s.title,tabs+example,go)}
    ${panel("list","核对清单",`<ol id="steps">${s.steps.map(([title,note])=>`<li><strong>${title}</strong>${note}</li>`).join("")}</ol>`+
      tip("共享范围",s.area,"t-green"))}</div>`+
    `<nav class="quick-links" aria-label="协作快捷入口">${[
      ["download","安装与连接","install"],["pulse","检查连接","check"],
      ["path","何时用网页？","collaborate"],["check","核对验收","review"],
    ].map(([i,title,key])=>`<a href="${href(key)}">${icon(i)}${title}${icon("right")}</a>`).join("")}</nav>`;
}

function install() {
  const plugin=fold("01　核对来源，安装两项 Skill",`<p>在支持 codex plugin 的终端操作。先核对仓库与完整提交。已有同名来源时先查归属。</p>`+
    code("先查 main 的完整提交号","source")+code("替换 sha，再执行安装","plugin")+
    tip("核对","installed 和 enabled 均为 true。保留 installedPath，文件接入需要它。","t-green"),true);
  if (mode==="chat") return panel("download","安装协作插件",plugin,badge("纯对话"))+
    tip("接下来","核实会话模式和发送范围，只使用 $chat-collaboration。无需准备 CLI 或隧道。")+action("collaborate","填写正式问题");
  const requirements="macOS / Linux · Node.js 22+ · npm · rg · Gitleaks (dir) · lockf / flock"+(mode==="git"?" · Git (check-attr --source) · diff":"");
  return flow("接入顺序",[["download","插件","核对完整提交号"],["terminal","本机工具","安装同版 CLI"],["stack","只读快照","先试读再共享"],["link","连接 Chat","在原会话查证"]],action("check","连接检查"))+
    panel("download","在自己的电脑上接入",tip("环境",requirements)+
    `<div class="details push">${plugin}`+
    fold("02　安装同版 CLI",`<p>替换 installedPath，沿用核实过的 sha。选择来源目录之外的新位置。同名目录保留原件。</p>`+
      code("同一终端 · 版本应与插件一致","cli")+
      tip("保留锁文件","用 npm ci --ignore-scripts --prefix \"$prefix\" 复装。不要把配置与状态打进安装包。"))+
    fold("03　选择路径并生成私有配置",`<p>${mode==="git"?"只选有提交的完整仓库根。允许范围也可能包含未跟踪文件和历史。":"普通目录不能位于 Git 工作区内。嵌套仓库请单独配置。"}</p>`+
      code("替换示例路径 · doctor 通过后，首次执行 init","init-"+mode)+
      facts([["来源","repositoryRoot 为绝对路径。allowPaths 只列获准的相对路径。"],["私有配置","配置 0600，stateDirectory 0700，均在来源目录外。每个项目单独配置。"],["缩小范围","先停旧实例，撤销旧访问。按新路径重新采集、核对。"]]))+
    fold("04　固定版本，静默试读",code("记录本轮快照 ID 和试读结果","probe-"+mode)+tip("核对",scene[mode].verify.split("\n")[0],"t-green")+action("snapshots","查看版本与撤销规则"))+
    fold("05　连接网页 Chat",`<p>核实组织、工作区、应用和专用 tunnel_id。检查 tunnel-client、curl、lsof。不同来源分别绑定。</p>
      <a class="text-link" target="_blank" rel="noopener" href="https://developers.openai.com/api/docs/guides/secure-mcp-tunnels">OpenAI 隧道指南${icon("open")}</a>`+
      code("只生成配置 · 核对通道 main","prepare")+
      tip("密钥留在本机","用安全入口保存到状态目录的 runtime.key，权限 0400。不要输入到本页、聊天或命令行。","t-amber")+
      code("终端 A · 保持前台运行","tunnel-run")+code("终端 B · 设置相同的 cli、cfg 再检查","tunnel-check")+
      `<p>在目标工作区连接同一隧道与只读应用，工具有变化时刷新。第一条正式请求中读取同一版本和一处已知原文。</p>`+
      action("check","逐项核对"))+
    fold("可选　注册给本机 Codex 客户端",`<p>只供网页访问时跳过。仅在允许当前 Codex 配置下其他会话访问时注册。每个项目选独立的 collab- 名称。</p>`+code("本机注册","register"))+
    fold("可选　从源码分发安装包",code("源码根目录 · 归档与校验","archive")+
      block("接收方 · 从可信渠道核对摘要后安装",'npm install --ignore-scripts --prefix "$prefix" "./$archive"'))+
    "</div>",action("maintain","升级与回退"))+
    tip("本机入口","同一终端依次执行，每步确认成功再继续。来源配置已有时跳过 init。");
}

const checks = {
  person:["shield","目标身份","账号、工作区、会话模式、指定模型和项目归属均已核实"],
  question:["edit","授权文字","只有本轮需要的原话、背景和验收要求"],
  source:["folder","可读路径","来源、允许路径和排除清单符合本轮授权"],
  local:["terminal","本机试读","ready=true，sourceRead=true，快照 ID 一致"],
  head:["git","基线提交","headMatches=true，HEAD 来自同一仓库，差异层已区分"],
  tunnel:["pulse","隧道连接","本机进程、子进程和最近轮询正常，网页应用绑定同一隧道"],
  remote:["chat","网页取证","Chat 读回相同 ID 和实际工具清单，已知原文的摘要一致"],
  sent:["send","消息送达","在目标链接里核实已发送内容，没有重复发送或拆分"],
  answer:["check","实际答复","逐条对照原话，确认建议有依据，未授权工具没有参与"],
  outcome:["eye","结论依据","区分已核实、推断和缺项。每个关键判断都有原证位置"],
  original:["file","原件核实","文件名、版本和全文摘要一致。图片按原始像素逐张核对"],
  index:["list","全量评审时","索引 complete=true，文件、补丁、补丁块与组数均对齐"],
  behavior:["check","行为复验","相关测试或实际页面结果与结论一致，未覆盖部分已注明"],
  revisit:["cycle","补问与复验","同一任务沿用原链接，只补变化和未决问题"],
};
function checklist(keys,title) {
  const id=page+"-"+mode;
  if (!checked.has(id)) checked.set(id,new Set());
  const selected=checked.get(id);
  return panel("check",title,keys.map(key=>{
    const [i,label,value]=checks[key];
    return `<label class="checkline"><input type="checkbox" value="${key}" ${selected.has(key)?"checked":""}>
      <span class="row">${icon(i)}${label}</span>${icon("right")}<span>${value}</span></label>`;
  }).join("")+`<div class="between push"><small>仅记录本页手动核对结果，不探测服务。刷新后清空。</small>${button("复制核对记录","report")}</div>`,
    `<div class="row"><progress aria-label="手动核对进度" value="${selected.size}" max="${keys.length}"></progress><span id="done">${selected.size} / ${keys.length}</span>${button("重置","reset","cycle","quiet")}</div>`);
}
function check() {
  const chat=mode==="chat";
  return checklist(chat?["person","question","sent","answer"]:["person","source","local",...(mode==="git"?["head"]:[]),"tunnel","remote"],"连接检查 · 手动核对")+
    panel("help","如何核对",chat ? tip("不发测试消息","核实目标后，直接发送第一条正式问题。确认实际送达和答复。"):
      fold("本机通过，网页却读不到文件",`<p>核对只读应用和隧道绑定，再请 Chat 读同一快照和一处已知原文。</p>`+
        code("检查现有连接，不启动或切换服务","tunnel-check"),true)+
      fold("怎样复查指定版本？",`<p>先把 snapshot_id 设置为完整回执 ID。${mode==="git"?"head 是独立核实的完整提交号。":""}这一步只读，不会刷新快照。</p>`+
        block("静默试读",'"$cli" probe "$cfg" "$snapshot_id"'+(mode==="git"?' "$head"':""))),action("faq","排查问题"));
}

// 各分支只演示操作选择。结果区不调用会话或文件工具。
const scenarios = {
  read: ["读会话", {
    history: ["查历史", "api", "定位授权会话", "账号 · 项目或无项目 · 会话 ID", "读取指定轮次", "list_threads → read_thread", "只读结束", "不创建、不发消息、不改名"],
    cut: ["单条被截断", "api", "发现截断", "truncated = true", "提高读取上限", "maxOutputCharsPerItem", "复核同一条", "核对 ID 与前缀，仍缺时查原文"],
    image: ["缺图或附件", "web", "正文缺关键依据", "仅有文字或摘要", "打开原件", "原会话的官方附件或图表", "对照内容", "核对实际画面、文件和摘要"],
    page: ["查更早的消息", "api", "还有未读页", "检查轮次和轮内游标", "按原条件续读", "nextCursor · nextItemCursor", "按消息 ID 去重", "核对角色和先后顺序"],
  }],
  send: ["发消息", {
    first: ["新建聊天", "web", "核实发送授权", "模式已核 · 无用户草稿", "核对网页设置", "确认账号、目标、模型与档位", "首问带上任务", "保存链接，用接口核对送达"],
    upload: ["附件或应用", "web", "核对授权材料", "限定应用和允许共享的范围", "读回网页草稿", "核实文件、应用标签和正文", "只发一次", "检查送达与附件是否完整"],
    text: ["纯文字续问", "api", "已有授权会话", "无草稿 · 模型和档位有保证", "发送核好的全文", "send_message_to_thread", "核对新增消息", "读取原会话和本轮正文"],
    model: ["档位无法保证", "web", "接口缺少设置", "不能推定继承网页档位", "在原页确认", "读回指定模型、档位和草稿", "原页发送一次", "仍无法核实就停发"],
    strict: ["仅限普通 Chat", "stop", "发送前核验", "未取得同一 ID 的 isWork=false 回执", "暂停输入和上传", "不发初始化消息，不借旧会话", "等待目标可核验", "发送后再核对同一 ID 和模式"],
    blocked: ["目标存疑", "stop", "身份或权限不符", "重名、模式不符或已有草稿", "保留材料", "不上传、不试发、不覆盖", "核实后再决定", "只读授权不包含发送"],
  }],
  wait: ["等答复", {
    pending: ["只有提问", "api", "状态显示完成", "completed，但只有用户消息", "间隔查原会话", "read_thread", "继续等答复", "对齐本轮提问和实际助手正文"],
    lost: ["送达不明", "stop", "请求超时", "列表暂时看不到新消息", "先查原消息", "核对上次送达位置和附件", "不要换入口重发", "确实未送达且仍获准才补发"],
    done: ["已有答复", "api", "锁定本轮问答", "检查消息 ID 和截断标志", "读回完整正文", "read_thread", "对照原证", "区分实际证据、推断和缺口"],
  }],
  rename: ["改标题", {
    title: ["本轮新建", "api", "有命名授权", "核对创建记录与会话 ID", "按 ID 命名", "set_thread_title", "同一 ID 读回", "核对新标题，消息不重发"],
    keep: ["已有用户标题", "stop", "用户已命名", "指定标题或手动改名", "保留原题", "不提交改名", "继续原任务", "按原链接定位"],
  }],
};
let task="read", exampleCase="history";
function channelExplorer() {
  const cases=scenarios[task][1];
  const [,channel,...parts]=mode==="chat" && exampleCase==="upload"
    ? ["附件或应用","stop","当前只讨论文字","未获准读文件","保留原范围","不传附件，不连接 MCP","按需另行核实","先确认分享对象和材料"]
    : cases[exampleCase];
  const [label,glyph]={api:["内置接口","terminal"],web:["官方网页","monitor"],stop:[task==="rename"?"不改名":"暂停发送","shield"]}[channel];
  const labels=items=>Object.fromEntries(Object.entries(items).map(([id,[name]])=>[id,name]));
  const route=[["当前情况","eye"],[label,glyph],["下一步","right"]].map(([name,i],n)=>
    `<li><span class="row">${icon(i)}${name}</span><b>${parts[2*n]}</b><span>${parts[2*n+1]}</span></li>`).join("");
  return panel("path","收发演示 · 不会实际发送",
    switches("当前情况",labels(cases),"case",exampleCase)+
    `<ol class="route-demo" aria-live="polite" data-channel="${channel}">${route}</ol>`,
    switches("协作动作",labels(scenarios),"task",task),"flow explorer");
}

function collaborate() {
  const example=sample("brief-"+mode).split("\n\n");
  const values=drafts.get(mode) || example;
  const fields=["用户原话",mode==="chat"?"可用材料":"授权范围与版本","请回传的证据和通过标准"];
  const editor=fields.map((label,i)=>`<label class="field">${label}<textarea maxlength="4096" rows="${i===1?4:3}" data-field="${i}" autocomplete="off">${safe(values[i])}</textarea></label>`).join("");
  const capabilities=panel("terminal","当前会话接口能力",
    facts([
      ["内置会话接口","查找、读回和按授权命名会话。核实目标、模型和推理档位并确认没有用户草稿后，可用接口续发纯文字。"],
      ["通过官方网页发送","核实授权和模式后在新会话首发。需要上传附件、选择应用，或接口无法保证指定模型和推理档位时，从网页核对并发送。"],
      ["按需回网页补查","接口未读齐时，回原会话查阅完整正文、原图、附件或可交互产物。"],
    ])+
    `<p>会话操作取决于当前 Codex 宿主提供的接口。本项目的 MCP 按授权提供只读文件和 Git 证据。</p>`);
  return capabilities+channelExplorer()+
    `<div class="duo">
    ${panel("edit","编辑交接内容",`<div class="with-gap">${editor}<small>内容仅在当前页面内存中保留，模式间独立。页面不会发送消息。请勿输入凭据。</small></div>`,button("恢复示例","restore","cycle","quiet"))}
    ${panel("send","交接预览",`<div class="snippet"><pre id="preview" class="prose">${safe(values.join("\n\n"))}</pre></div><div class="push">${tip("复制后",mode==="chat"?"核对正文和接收目标。":"替换尖括号里的内容。先核对只读应用和版本，再将问题交给 Codex。")}</div>`,button("复制交接","preview","copy","primary"))}
    </div>`+
    panel("help","交接边界",
      facts([["留在本机","凭据、未授权文件、完整私有快照、日志与执行计划"],["随问题发出",mode==="chat"?"用户原话和问题":"原话、授权范围、版本、验收标准及必要附件"],["按需查证",mode==="chat"?"仅本轮获准文字。无文件工具。":"只读应用按快照 ID 获取允许范围内的证据。"]])+
      fold("什么时候请 ChatGPT 参与？",facts([["授权","每次核实本轮授权或项目预授权的接收方、任务、材料、期限与撤回情况。仅本地或只查阅时不发。"],["分工","定案前给事实与约束，请 ChatGPT 比较方案、找反例。Codex 负责实现、复现和验证，本地通过后再送验。"],["模式","未限定模式时可用已核实的官方合并入口。即使读回 isWork=true，仍按工具回执判断能否取证。仅限普通 Chat 时，输入前必须核实同一 ID 的 isWork=false。"],["档位","网页默认最新可用 Astra。常规讨论用 Medium，复杂设计或跨模块验收用 High，重大取舍用 XHigh。指定优先，Pro 须明确指定。核实不了就停发。"]]))+
      fold("如何查齐会话？",facts([["定位","list_projects 核对归属。list_threads 使用 source=chatgpt、mode=history，有项目时限定 projectId。"],["分页","read_thread 按 threadId 读回。用 page.nextCursor 续轮次，用 nextItemCursor 续轮内项目。"],["等待","仅明确支持该类会话 时用事件等待。wait_threads 报目标错误就间隔读原会话。"],["改名","set_thread_title 指定 source=chatgpt 和会话 ID，仅按授权处理自建 Chat。"]]))+

      fold("哪些情况需要先建联？","<p>只有明确要求先有标题或链接、而界面必须首发才能取得时，才用无材料的最短初始化消息。目标未核实或已有草稿时保留材料，不能发消息试探。</p>")+
      fold("怎么确认没有重发？","<p>多行用已验证的整段粘贴或 Shift+Enter 逐段输入，逐段核对全文与消息数。确认标签和附件后只发一次，按同一 ID 复核模式和完整送达。连接恢复时先回到原会话查看最后送达位置，只补缺项。</p>")+
      fold("要核实界面和文件怎么办？","<p>发送获准的关键状态或原像素局部。完整原图可用 ZIP，逐张核对文件名、像素、SHA-256 和未在问题中写出的画面细节。原稿按实际字节复核。</p>"));
}

const versions = {
  fix:["固定评审","B","A、B","启用 B，固定本次和同范围上一版。续评时明确传 ID。",'"$cli" snapshot "$cfg" --for-review'],
  commit:["只看提交","A","A、C","C 只含 HEAD 树。默认连接仍读工作区 A，评审时要传 C 的完整 ID。",'"$cli" snapshot "$cfg" --for-review --committed'],
  switch:["切换默认","B","A、B","先核对 B 的授权与内容。切换默认版本不会删除 A，也不会自动改变固定列表。",'"$cli" activate "$cfg" "$id_b"'],
  revoke:["撤销旧版","B","B","当前为 B，撤销 A 的评审访问。重复撤销返回 not-pinned。",'"$cli" revoke "$cfg" "$id_a"'],
};
let versionAction="fix";
function snapshots() {
  if (mode==="chat") return panel("chat","纯对话没有快照",
    `<div class="between"><p>只需核对本轮原话、实际答复与会话链接。需要查文件时再选择来源。</p>${action("collaborate","准备文字交接")}</div>`);
  const items=Object.entries(versions).filter(([k])=>mode==="git"||k!=="commit");
  if (!items.some(([k])=>k===versionAction)) versionAction="fix";
  const [,active,pins,detail,command]=versions[versionAction];
  const before=versionAction==="revoke"?"B": "A";
  const prior=["switch","revoke"].includes(versionAction)?"A、B":"A";
  const menu=switches("快照操作",Object.fromEntries(items.map(([k,[title]])=>[k,title])),"version",versionAction);
  const state=(label,current,saved)=>`<div class="state-box"><small>${label}</small>
    <div>默认读取 <b class="chip">${current}</b></div>
    <div>固定列表 ${saved.split("、").map(key=>`<b class="chip pinned">${key}</b>`).join("")}</div></div>`;
  return panel("stack","快照切换示意",menu+
    `<div class="duo push version-view"><div class="states" aria-live="polite">
    ${state("操作前",before,prior)}${icon("right")}${state("操作后",active,pins)}</div>
    <div class="with-gap">${block("本机命令 · A、B 为示例版本"+(mode==="git"?"，C 为提交版":""),command)}<p>${detail}</p></div></div>`+
    tip("版本访问","示意中的 ID 请替换为实际完整值。撤销不清除本机副本，不影响单独启动的固定服务，也无法收回已发送的内容。","t-amber"),badge("本页不执行命令"))+
    (mode==="git"? flow("看清两层差异",[["git","HEAD","基线提交"],["file","暂存区","staged 对比 HEAD"],["folder","工作区","working 对比暂存区"]])+
      tip("仅获准共享提交时","使用隔离的干净检出与专用连接，避免原工作区或其他固定版本仍能被读取。"):"")+
    panel("eye","查看可读文件",`<div class="with-gap"><p>选择新文件名。需要指定版本时在命令末尾追加完整快照 ID。查看器不嵌入正文，路径与摘要仍应留在私有位置。</p>${code("生成独立的离线快照查看器","viewer")}</div>`,action("tools","查阅工具"));
}
const receipts = {
  ready:["所选检查通过","无未决项。还要核对实际原证及验收范围。"],
  incomplete:["仍需补验","检查失败、测试未完整执行或仍有未决项。"],
  stale:["需要重新取证","执行中候选或环境发生变化，或无法再次核实。"],
};
let result="ready", coverage="missing";
function coverageExample() {
  const complete=coverage==="full";
  const values=[["文件",8,12],["补丁",9,14],["补丁块",16,24],["目录组",2,3]];
  const counters=values.map(([name,n,total])=>`<div><div class="between"><span>${name}</span><b>${complete?total:n} / ${total}</b></div>
    <progress aria-label="${name}覆盖示例" value="${complete?total:n}" max="${total}"></progress></div>`).join("");
  return `<div class="sample panel-head"><h3>覆盖示例 · 模拟数据</h3>
    ${switches("覆盖示例",{missing:"缺少一页",full:"已补齐"},"coverage",coverage)}</div>
    <div class="counters ${complete?"full":""}" aria-live="polite">${counters}</div>`+
    (complete?tip("complete=true","四项计数一致，索引覆盖完整。再核实结论所依据的原文和行为测试。","t-green"):
      tip("complete=false","还有一页回执和一组证据待补。带上同一快照 ID 取缺页，再按目录补齐证据路径。","t-amber"));
}

function review() {
  const git=mode==="git";
  return (git ? flow("全量变更索引对账",[["list","收齐分页","保留每页 receipt"],["file","批读原文","每次最多 6 段"],["path","按组归纳","涵盖所有新增入口"],["check","对账计数","文件、补丁、块和组"]],action("tools","查工具"))+
    panel("stack","怎样判定覆盖完整",coverageExample()+
      fold("如何提交缺项和证据路径？",`<p>用 review_change_index 先取概览，按同一 snapshotId 读齐第 1 页到 pageCount。用 read_review_evidence 按需批读。向 verify_change_coverage 传 pages 和 summaries。每页给出 page、receipt，每组给出 directory、summary 和组内 evidencePaths，包含所有 entryCandidate。</p>`)+
      `<p>仅适用于工作区。实际结果需核对 coverageScope=change_index、complete=true，以及 indexedCoverage 与 totals 的四项计数。</p>`) : "")+
    panel("check","独立验收结论",facts([["通过","原标准逐项满足，ChatGPT 明确通过，Codex 核实同版原证。"],["不通过","给出可复现反例。按授权修复并局部复测，回原会话按原标准复验。"],["证据不足","列出缺失的原证，补证再判。消息送达、索引齐全或本地测试通过均不能单独证明验收通过。"]]))+
    checklist(mode==="chat"?["sent","outcome","revisit"]:["sent","original","outcome",...(git?["behavior"]:[]),"revisit"],"验收前 · 手动核对")+
    (mode==="chat"?"":panel("check","本机测试回执",
      switches("回执状态",Object.fromEntries(Object.keys(receipts).map(k=>[k,k])),"result",result)+
      `<div class="push">${tip(...receipts[result], result==="ready"?"t-green":"t-amber")}</div>`+
      fold("本机如何执行并复核可信计划？",`<p>先审核要执行的命令。计划与回执都放在来源和状态目录之外。计划权限 0600。仅所有输入与环境均可核实时才开启 reuse，默认关闭。</p>`+
        code("本机 JSON 计划示例","plan")+code("plan 是计划路径，new_dir 是外部新目录","receipt")+
        `<p>verify 不重新执行检查。候选版本、计划、环境、日志或证据变化就重新核实。未纳入快照的依赖、远端和人工操作另查证据。</p>`),
        badge("只在本机运行")));
}

const toolGroups=[
  ["目录与文件",[
    ["repo_snapshot","核对 ID、类型、基线和工具清单。目录用 view=source。"],
    ["search_source","区分大小写的字面搜索，按路径缩小范围。"],
    ["read_source","批读原文，按行列续读，核对全文摘要。"],
  ]],
  ["本地差异与历史",[
    ["read_diff","按 staged 或 working 读取单个文件的补丁。"],
    ["list_commits","列出从当前快照 HEAD 可达的获准提交。"],
    ["read_commit_diff","用完整 SHA 查提交补丁，合并提交对比第一父提交。"],
    ["read_commit_source","按完整 SHA 和路径读取提交时的原文。"],
  ]],
  ["工作区评审",[
    ["review_change_index","先查概览，再按页码取变更索引和回执。"],
    ["read_review_evidence","同一快照一次最多 6 段源码或补丁。"],
    ["verify_change_coverage","核对页回执、目录摘要和新增入口证据。"],
  ]],
  ["可选 GitLab",[
    ["gitlab_merge_requests","查看合并请求或指定 iid 的详情。"],
    ["gitlab_merge_request_diff","核对实际差异版本与两端获准路径。"],
    ["gitlab_ci","按完整提交号、合并请求或流水线查作业。"],
    ["gitlab_job_log","核对作业、提交和实际日志。"],
  ]],
];
function tools() {
  if (mode==="chat") return channelExplorer()+tip("纯对话","按本轮授权处理文字，不调用文件工具。")+action("collaborate","准备文字交接");
  const git=mode==="git";
  const group=([title,rows],i)=>fold(title+"　·　"+rows.length+" 个",facts(rows.map(([name,use])=>["<code>"+name+"</code>",use]))+
    (i===3?tip("另行授权","仅活动 Git 服务可启用。元数据与日志另核权限。固定服务和文件夹模式不注册 GitLab。","t-amber")+
      code("配置中启用 gitlab 后填写私有 gitlab.json","gitlab")+
      facts([["权限","gitlab.json 与 gitlab.token 均为 0400，只向核实的 HTTPS 服务提供只读令牌。"],["macOS 钥匙串","可改用 keychainService 和 keychainAccount。"]]):""),i<3);
  return panel("tools","只读工具",`<div class="tool-list">${toolGroups.slice(0,git?4:1).map(group).join("")}</div>`,badge(git?"10 个基础 · 4 个可选":"3 个工具"))+
    panel("file","分页与截断",facts([["目录","nextSourceOffset → sourceOffset"],["搜索和清单","nextCursor → cursor。空页有游标时继续，进程重启后从头核实。"],["长文件","nextStartLine、nextStartColumn → 下一段。检查整份 sha256。"],
      ...(git?[["提交历史","仅从快照 HEAD 可达的提交。pendingVisibility 时按 cursor 继续确认。"]]:[]),
      ["调用异常","整次失败查 isError 和错误码。批读逐项查 error。"]]));
}
function maintain() {
  const files=mode!=="chat";
  return flow("升级顺序",[["pin","记录版本","保留旧安装与配置"],["download","新目录验证","先核实目标提交"],["cycle","空闲切换","保留回退入口"],["check","实际复核","核对目标与结果"]])+
    panel("cycle","升级与回退",facts([
      ["升级","核实安装来源与完整 SHA。需要重新添加专属市场时，先确认没有其他使用者。保留原版本与锁文件。"],
      ...(files?[["切换","新目录先试读。确认无请求后停旧实例，保全原服务定义与 tunnel.yaml。路径改变时按原绑定重新生成配置。切换后检查新旧快照及网页应用。"]]:[]),
      ["回退","先停用新版本，确认访问范围没有收窄，再恢复旧版本、依赖和配置并复验。"],
    ]),action("install","安装步骤"))+
    (files ? panel("monitor","可选用户级自启动",
      `<div class="with-gap"><p>只生成服务定义，不会自动启用。先核对归属，在无请求时停止前台实例。一次只运行一个服务。</p>`+
      block("生成定义",'"$cli" tunnel "$cfg" service')+code(platform==="mac"?"将 plist 复制到 ~/Library/LaunchAgents/。target 是复制后的绝对路径":"file 为 service 文件绝对路径","service-"+platform)+
      tip("启动后","检查最近轮询。停用后确认进程退出再移走本次定义。Linux 再执行 systemctl --user daemon-reload。")+"</div>",
      switches("操作系统",{mac:"macOS",linux:"Linux"},"platform",platform)):"")+
    panel("download","移除专属安装",
      (files?fold("先停用服务并撤销网页访问",`<p>撤销对应隧道和网页应用的授权。曾注册本机 Codex MCP 时，使用原安装位置和名称注销。</p>`+
        block("仅已注册的本机客户端",'node "$setup" unregister "$prefix" collab-app "$cfg"')):"")+
      fold("核对市场归属后移除插件",code("确认没有其他使用者","remove")+
        tip("私有资料","单独管理配置、凭据、快照和回执。不要删除其他项目共用的市场或安装。","t-amber")));
}
function embed() {
  const groups=[["普通目录",3,"目录 · 搜索 · 原文"],["Git 基础",4,"加工作区补丁"],["提交历史",7,"加提交与历史文件"],["变更评审",10,"加索引与对账"],["另接 GitLab",14,"加 MR、流水线和日志"]];
  const tiers=groups.map(([name,n,cap])=>`<li><span>${name}</span><strong>${n}</strong><progress aria-label="${name}工具数" value="${n}" max="14"></progress><small>${cap}</small></li>`).join("");
  return flow("已有服务的集成边界",[["shield","项目宿主","授权路径和凭据"],["stack","公共核心","生成、扫描与封存"],["tools","只读服务","按版本查询"]],action("tools","工具速查","git"))+
    panel("list","按需注册工具",`<ol class="tiers">${tiers}</ol>`,badge("GitLab 仅限活动 Git 服务"))+
    panel("code","接入公共核心",
      fold("01　按完整 Git 提交锁定依赖",code("在服务的 npm 包目录执行","pin")+
        tip("切换前","核对提交、依赖、锁文件和归档完整性。验证工具、扩展、越界拒绝、历史与固定版本。"))+
      fold("02　最小 Git 服务",code("server.mjs · 直接依赖 MCP SDK，先准备已启用快照","server")+
        block("基础查询与历史，共 7 个工具","node server.mjs /absolute/path/to/repository.json"))+
      fold("03　扩展一个只读工具",code("替换上例注册调用，放在 server.connect 之前","extension")+
        facts([["版本","selectSnapshot 只选择获准 ID。禁止拼接客户端路径。"],["注册","register 核对输入和快照。独立扩展用 extraTools 声明实际名称。"],["异常","选择失败查 SNAPSHOT_UNAVAILABLE，版本不符查 SNAPSHOT_MISMATCH，读取异常查 SNAPSHOT_READ_FAILED。"]]))+
      fold("04　由项目管理采集和启用",facts([
        ["授权","宿主控制 allows、扫描器和例外。远程只注册只读工具。"],
        ["采集","私有草稿内 captureWorktree → scanSnapshot → verify。命中时排除整份文件和关联补丁，历史沿用同一策略。"],
        ["封存","sealSnapshot → loadSnapshot → verifyPayload。核对 scopeId 与路径，未绑定范围的清单逐项核对。"],
        ["启用","按审批与并发约束原子切换。失败保留旧版，清理本次未发布草稿。"],
      ]))+
      fold("模块索引",facts(Object.entries(modules).map(([key,label])=>["<code>"+key+"</code>",label]))),action("install","安装向导"));
}
const issues=[
  ["目标或同名应用无法确认","先核实账号、工作区、会话模式、项目归属和应用。遇到重名或现有草稿就保留材料，不用试探消息确认身份。","check"],
  ["发送中断，是否需要重发？","回原链接核实最后送达的消息及附件。已送达的不再发送，只有确认遗失的内容才补发。","collaborate"],
  ["怎样减少重复背景和 token？","只保留本轮原话、版本、范围、关键数字和验收标准。同一版本且已核实的证据直接引用。","review"],
  ["doctor 显示缺少工具","检查 PATH、文件锁、rg 和 Gitleaks。Git 模式还需要 diff 和支持 check-attr --source 的 Git。不要跳过扫描。","install"],
  ["快照失败或出现 conflict","保留原版本。检查并行写入、Git 属性冲突和活动指针。退出码 2 时先读回，保留 .activation.lock 文件。","snapshots"],
  ["ready 为真，但 sourceRead=false","没有可试读的当前文件时，服务仍可能就绪。核对批准路径与排除项，只有删除补丁时不要报告文件读取成功。","check"],
  ["为什么部分文件没有出现？","只收常规 UTF-8 文本。隐藏路径、链接、凭据、.state、.token、超限和扫描命中的内容会排除。Git 还检查 export-ignore。单文件上限 8 MiB，单补丁 20 MiB，合计 160 MiB。","snapshots"],
  ["SNAPSHOT_MISMATCH 或版本不一致","确认当前应用与配置归属、快照 ID 和授权。Git 同时核对 HEAD，基线相同也可能有不同的工作区内容。","snapshots"],
  ["本机正常，网页没有可用工具","核对隧道绑定、回环监听端口、最近轮询和网页应用。工具变动时刷新同一应用，再在正式问题中请 Chat 读回同一版本。","check"],
  ["服务未启动，遗留 tunnel.pid","核对进程、启动器和监听归属。只有确认旧实例已退出且无并发启动后，才保全原标记并恢复。","maintain"],
];
function faq() {
  return panel("help","问题排查",issues.slice(0,mode==="chat"?3:issues.length).map(([title,text,target])=>
    fold(title,`<p>${text}</p>${action(target,topics[target][0])}`)).join(""),action("check","回到检查"));
}

function sidebar(mobile=false) {
  const collapsed=document.body.classList.contains("collapsed");
  const control=mobile?["close","close","关闭目录"]:["collapse","sidebar",collapsed?"展开侧栏":"收起侧栏"];
  return `<div class="brand"><span class="mark">${icon("logo")}</span><strong>协作指南<small>Codex × ChatGPT</small></strong>
    <button class="icon-only" data-action="${control[0]}" title="${control[2]}" aria-label="${control[2]}">${icon(control[1])}</button></div>
    <nav class="nav" aria-label="文档章节">${Object.entries(sections).map(([name,keys])=>
      `<p>${name}</p>`+keys.map(key=>{
        const [label,glyph]=topics[key];
        return `<a href="${href(key)}" title="${label}" aria-label="${label}" ${page===key?'aria-current="page"':""}>${icon(glyph)}<span>${label}</span></a>`;
      }).join("")).join("")}</nav>
    <div class="rail-foot">
      <button data-action="appearance" title="外观与密度" aria-label="外观与密度">${icon("tune")}<span>外观与密度</span></button>
      <a class="btn" href="${safe(location.pathname)}" download="codex-collaboration-guide.html" title="保存离线指南" aria-label="保存离线指南">${icon("download")}<span>保存离线指南</span></a>
    </div>`;
}
const menu=document.querySelector(".modes");
function drawMain() {
  get("body").innerHTML=topics[page][2]();
}
function render() {
  const [title]=topics[page];
  get("rail").innerHTML=sidebar();
  get("page-title").textContent=title;
  document.title=title+" · "+modes[mode]+" · Codex × ChatGPT 协作指南";
  for (const item of menu.children) item.setAttribute("aria-pressed", String(item.dataset.mode===mode));
  drawMain();
  const idx=order.indexOf(page), prev=order[idx-1], next=order[idx+1];
  get("pager").innerHTML=(prev?`<a class="text-link" href="${href(prev)}">${icon("left")}${topics[prev][0]}</a>`:"")+
    (next?`<a class="btn" href="${href(next)}">${topics[next][0]}${icon("right")}</a>`:action("start","返回快速接入"));
}
function route() {
  if (location.hash==="#workspace" && get("body").childElementCount) return;
  const [target,selected]=location.hash.slice(1).split("-");
  page=Object.hasOwn(topics,target)?target:"start";
  if (Object.hasOwn(modes,selected)) mode=selected;
  storage.save("mode",mode);
  tab="task";
  render();
  window.scrollTo(0,0);
}
function feedback(message) {
  clearTimeout(timer);
  get("message").textContent=message;
  timer=setTimeout(()=>{get("message").textContent="";},2600);
}
async function copy(node,control) {
  const text=node.textContent;
  if (!text.trim()) return feedback("请先填写交接内容");
  let result;
  try {
    await navigator.clipboard.writeText(text);
    result="已复制";
  } catch {
    if (!node.isConnected || node.textContent!==text) return;
    const range=document.createRange();
    range.selectNodeContents(node);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    node.scrollIntoView({block:"center"});
    result="已选中";
  }
  if (node.textContent!==text || !node.isConnected) return;
  feedback(result==="已复制"?"已复制到剪贴板":"已选中文本，请使用系统复制操作");
  const span=control.querySelector("span");
  if (span) {
    const initial=span.dataset.original||span.textContent;
    span.dataset.original=initial;
    span.textContent=result;
    setTimeout(()=>{span.textContent=initial;},2100);
  }
}
function results() {
  const q=get("query").value.trim().toLowerCase();
  const entries=order.filter(key=>{
    const [title,, ,terms]=topics[key];
    const extra=key==="tools"?toolGroups.flat(4).join(" "):key==="faq"?issues.flat().join(" "):
      key==="collaborate"?JSON.stringify(scenarios):key==="embed"?JSON.stringify(modules):"";
    return [key,title,terms,extra].join(" ").toLowerCase().includes(q);
  });
  const match = q && Object.entries(scenarios).flatMap(([action,[,examples]])=>
    Object.entries(examples).map(([name,details])=>({action,name,details})))
    .find(({details})=>details.join(" ").toLowerCase().includes(q));
  get("hits").innerHTML=entries.length?entries.map(key=>{
    const hit=key==="collaborate" && match;
    const pick=hit?` data-pick="${hit.action}" data-example="${hit.name}"`:"";
    return `<a href="${href(key)}"${pick}>${icon(topics[key][1])}${topics[key][0]}<small>${hit?hit.details[0]:topics[key][3]}</small></a>`;
  }).join(""):
    "<p class='push'>没有匹配项。试试“快照”“试读”或工具名。</p>";
}
function search() {
  get("query").value="";
  results();
  get("finder").showModal();
  get("query").focus();
}
const system=matchMedia("(prefers-color-scheme: dark)");
function appearance() {
  const theme=storage.read("theme")||"dark";
  const density=storage.read("density")||"standard";
  document.documentElement.dataset.theme=theme==="auto"?(system.matches?"dark":"light"):theme;
  document.documentElement.dataset.density=density;
  for (const control of get("settings").querySelectorAll("input")) {
    control.checked=control.value===(control.name==="theme"?theme:density);
  }
}
function drawAndFocus(selector) {
  drawMain();
  document.querySelector(selector)?.focus({preventScroll:true});
}
function progress() {
  const selected=checked.get(page+"-"+mode);
  selected.clear();
  for (const input of document.querySelectorAll(".checkline input:checked")) selected.add(input.value);
  const bar=get("done").previousElementSibling;
  bar.value=selected.size;
  get("done").textContent=selected.size+" / "+bar.max;
  get("report")?.remove();
}
function copyReport(control) {
  get("report")?.remove();
  const text=[topics[page][0]+" · "+modes[mode]+" · 手动核对",
    ...[...document.querySelectorAll(".checkline input")].map(box=>{
      const [,item,criterion]=checks[box.value];
      return (box.checked?"[已核对] ":"[待核对] ")+item+"　"+criterion;
    })];
  const report=document.createElement("pre");
  report.className="snippet push";
  report.id="report";
  report.textContent=text.join("\n");
  control.closest("section").append(report);
  copy(report,control);
}
document.addEventListener("click",event=>{
  const anchor=event.target.closest("a");
  if (anchor) {
    if (anchor.classList.contains("skip")) {
      event.preventDefault();
      get("workspace").focus();
      window.scrollTo(0,0);
      return;
    }
    anchor.closest("dialog")?.close();
    if (anchor.dataset.pick) {
      task=anchor.dataset.pick;
      exampleCase=anchor.dataset.example;
      if (anchor.hash===location.hash) drawMain();
    }
    if (anchor.hash && anchor.hash===location.hash) window.scrollTo(0,0);
    return;
  }
  const btn=event.target.closest("button");
  if (!btn) return;
  const d=btn.dataset;
  if (d.mode && d.mode!==mode) location.hash=href(page,d.mode);
  if (d.tab) { tab=d.tab; drawAndFocus("[data-tab="+tab+"]"); }
  if (d.task || d.case) {
    if (d.task && d.task!==task) {
      task=d.task;
      exampleCase=Object.keys(scenarios[task][1])[0];
    }
    if (d.case) exampleCase=d.case;
    drawAndFocus(d.task?"[data-task="+task+"]":"[data-case="+exampleCase+"]");
  }
  if (d.version) { versionAction=d.version; drawAndFocus("[data-version="+versionAction+"]"); }
  if (d.coverage) { coverage=d.coverage; drawAndFocus("[data-coverage="+coverage+"]"); }
  if (d.result) { result=d.result; drawAndFocus("[data-result="+result+"]"); }
  if (d.platform) { platform=d.platform; storage.save("platform",platform); drawAndFocus("[data-platform="+platform+"]"); }
  switch (d.action) {
    case "collapse":
      document.body.classList.toggle("collapsed");
      get("rail").innerHTML=sidebar();
      get("rail").querySelector("button").focus();
      break;
    case "close": btn.closest("dialog").close(); break;
    case "appearance": btn.closest("dialog")?.close(); get("settings").showModal(); break;
    case "onboard":
      if (tab!=="task") { tab="task"; drawAndFocus("#onboard"); }
      copy(get("example"),get("onboard"));
      break;
    case "copy": copy(btn.closest(".snippet").querySelector("pre"),btn); break;
    case "preview": copy(get("preview"),btn); break;
    case "restore": drafts.delete(mode); drawAndFocus("[data-field]"); break;
    case "reset":
      for (const box of document.querySelectorAll(".checkline input")) box.checked=false;
      progress();
      break;
    case "report": copyReport(btn); break;
  }
});
get("body").addEventListener("input",event=>{
  if (event.target.matches("[data-field]")) {
    const values=[...document.querySelectorAll("[data-field]")].map(el=>el.value);
    drafts.set(mode,values);
    get("preview").textContent=values.join("\n\n");
  } else if (event.target.type==="checkbox") progress();
});
get("settings").addEventListener("change",event=>{
  storage.save(event.target.name,event.target.value);
  appearance();
});
get("search").onclick=search;
get("query").oninput=results;
get("query").onkeydown=event=>{
  if (event.key!=="Enter" || event.isComposing) return;
  // 关闭弹窗会把焦点还给搜索按钮，避免同一次回车再次触发它。
  event.preventDefault();
  get("hits").querySelector("a")?.click();
};
get("menu").onclick=()=>{
  get("drawer").innerHTML=sidebar(true);
  get("drawer").showModal();
};
document.addEventListener("keydown",event=>{
  if ((event.metaKey||event.ctrlKey) && event.key.toLowerCase()==="k" && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    search();
  }
});
window.addEventListener("hashchange",route);
system.addEventListener("change",appearance);
for (const e of document.querySelectorAll("[data-icon]")) e.insertAdjacentHTML("afterbegin",icon(e.dataset.icon));
get("version").textContent="Codex × ChatGPT　v"+version;
menu.innerHTML=Object.entries(modes).map(([key,title])=>`<button class="mode" data-mode="${key}">${icon(key)}${title}</button>`).join("");
appearance();
route();
