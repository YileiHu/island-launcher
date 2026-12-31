function date(time) { return new Date(time).toLocaleString("zh-CN",{hour12:false}); }
const markup = new WeakMap();
function patch(el,html) {
  if (markup.get(el)===html) return;
  const focused=el.contains(document.activeElement)?document.activeElement:null;
  const key=focused?.dataset.key;
  const ws=focused?.dataset.ws;
  const mark=focused?.closest("[data-item]")?.dataset.item;
  markup.set(el,html);
  el.innerHTML=html;
  if (ws) el.querySelector('[data-ws="'+CSS.escape(ws)+'"]')?.focus({preventScroll:true});
  else if (mark) el.querySelector('[data-item="'+CSS.escape(mark)+'"] select')?.focus({preventScroll:true});
  else if (key) el.querySelector('[data-key="'+CSS.escape(key)+'"]')?.focus({preventScroll:true});
}
function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="/icons.svg#${esc(name)}"/></svg>`;
}
const buttonIcons = {
  dev:"play", built:"box", verify:"verify", stop:"stop", generate:"plus",
  tests:"list", logs:"terminal", diagnosis:"activity", scenes:"history",
  copy:"copy", new:"plus", snapshot:"plus", relocate:"folder"
};
function Button(key,label,style="ghost small",disabled=false,title="") {
  const symbol=buttonIcons[key];
  return `<button type="button" class="btn ${style}" data-key="${esc(key)}" ${disabled?"disabled":""} title="${esc(title||label)}">${symbol?icon(symbol):""}${esc(label)}</button>`;
}
const scenario = () => view.data.scenarios.find(s=>s.workspaceId===view.workspaceId);
const active = () => [view.data.dev.run,...view.data.dev.built.map(b=>b.run)].find(r=>r?.workspaceId===view.workspaceId);
function renderSidebar() {
  const {workspaces,scenarios,activeAction}=view.data;
  $("#wsCount").textContent=workspaces.length+" 个";
  function row(id,name,ws,symbol="folder") {
    const generating=activeAction?.workspaceId===id;
    const state=generating?"生成中":!ws?"未生成":ws.running?(ws.devRunning?"开发版运行中":"构建版运行中"):ws.issues.length?"需要检查":ws.managed?"已生成":ws.rootPath.split(/[\\/]/).pop();
    return `<button class="ws-item ${view.workspaceId===id?"active":""}" data-key="ws" data-ws="${esc(id)}" aria-pressed="${view.workspaceId===id}">
      ${icon(symbol)}
      <span class="ws-name" title="${esc(name)}">${esc(name)}</span>
      <span class="dot ${generating||ws?.running?"run":!ws?"off":ws.issues.length?"bad":""}"></span>
      <span class="ws-root" title="${esc(state)}">${esc(state)}</span></button>`;
  }
  const available=scenarios.filter(s=>view.data.config.islandRepo || workspaces.some(w=>w.id===s.workspaceId));
  const sceneIcons={empty:"file",dirty:"alert",broken:"database"};
  patch($("#wsList"),workspaces.filter(w=>!w.managed).map(w=>row(w.id,w.name,w)).join("")+
    (available.length?'<div class="sidebar-head muted small">测试场景</div>':"")+
    available.map(s=>row(s.workspaceId,s.name,workspaces.find(w=>w.id===s.workspaceId),sceneIcons[s.id])).join(""));
}

function workspaceBanner(name,description,badge="",actions="") {
  return `<div class="vista">
    <div class="ws-title"><h2>${esc(name)}</h2>${badge}</div>
    <p class="ws-desc">${esc(description)}</p>
    ${actions?`<div class="ws-actions">${actions}</div>`:""}
  </div>`;
}

function workspaceBadge(label,tone="") {
  return `<span class="badge ${tone}">${esc(label)}</span>`;
}

function launchBadge(ws,run,broken,devError,builtError) {
  if (run?.diagnostic) return workspaceBadge(broken?"预期的启动错误":"数据根打开失败","warn");
  if (run) {
    if (Date.now()-run.startedAt<2000) return workspaceBadge("启动中","run");
    return workspaceBadge(ws.devRunning?"开发进程运行中":"构建进程运行中","run");
  }
  if (ws.issues.length) return workspaceBadge("需要检查","bad");
  if (broken) return workspaceBadge("预期数据库损坏","warn");
  if (devError && builtError) return workspaceBadge("暂不可启动","bad");
  if (devError) return workspaceBadge("仅构建版可用","warn");
  return workspaceBadge("可启动","ok");
}

function renderHeader() {
  const ws=selectedWorkspace(), meta=scenario(), el=$("#wsHeader");
  const {dev,built,preflight,preparing,activeAction}=view.data;
  const busy=!!activeAction||preparing;
  if (!ws) {
    if (!view.data.config.islandRepo) return patch(el,workspaceBanner("绑定开发工作区",
      "已选择 Island.exe。请新建工作区，绑定兼容的开发数据根和独立 profile。"));
    if (!meta) return patch(el,workspaceBanner("选择工作区","请选择一个测试场景，或新建工作区。"));
    const badge=activeAction?.workspaceId===meta.workspaceId?workspaceBadge("生成中","run"):workspaceBadge("未生成");
    return patch(el,workspaceBanner(meta.name,meta.description,badge,
      Button("generate","生成场景","primary",busy||!!meta.issue))+
      (meta.issue?`<div class="warning">${esc(meta.issue)}</div>`:""));
  }
  const other=dev.running&&!ws.devRunning;
  const issues=ws.issues.map(i=>i.message);
  const locked=preparing || activeAction?.workspaceId===ws.id;
  const devError=[...issues,...preflight.devErrors,other?"开发端口正由「"+dev.run.workspaceName+"」使用":""].filter(Boolean).join("；");
  const builtError=[...issues,...preflight.builtErrors].join("；");
  const run=active();
  const badge=launchBadge(ws,run,meta?.id==="broken",devError,builtError);
  const trouble=run?.diagnostic?"请查看启动诊断":!run?(view.data.config.islandRepo?devError:builtError):"";
  const paths=[["root","数据根",ws.rootPath],["profile","profile",ws.profileDir]].map(([key,label,file])=>
    `<div class="path-row"><span class="label">${label}</span><span class="value" title="${esc(file)}">${esc(file)}</span>${Button("open-"+key,"打开")}</div>`).join("");
  const description=ws.rootPath.split(/[\\/]/).pop()+" · 数据格式 v"+(ws.manifest?.version??"?");
  const hasRepo=!!view.data.config.islandRepo;
  const actions=[
    run?Button("stop","停止实例","danger"):hasRepo?Button("dev","启动开发","primary",locked||!!devError,devError):"",
    run?"":Button("built","启动构建版",hasRepo?"":"primary",locked||!!builtError,builtError||built.source),
    hasRepo?Button("verify","运行 verify","ghost",busy):"",
    ws.issues.length?Button("relocate","重新定位","",busy||!!run):"",
  ].join("");
  const more=el.querySelector("details")?.open && el.dataset.id===ws.id;
  el.dataset.id=ws.id;
  patch(el,`${workspaceBanner(ws.name,description,badge,actions)}
     <details ${more?"open":""}><summary data-key="details">工作区详情</summary>
       <div class="ws-detail">
         ${ws.description?`<p class="muted small">${esc(ws.description)}</p>`:""}${paths}
         <div class="ws-actions">${!ws.issues.length?Button("relocate","重新定位","ghost small",!!run||busy):""}${Button("open-release","发布目录")}${Button("open-logs","运行日志")}${!ws.managed?Button("remove","从列表移除","ghost small",!!run||locked):""}</div>
       </div>
     </details>
     ${trouble?`<div class="warning">${esc(trouble)}</div>`:""}`);
}
function renderDeck() {
  const {runs,reviewError,activeAction,preparing}=view.data;
  const ws=selectedWorkspace(),meta=scenario();
  const tabs=ws?.managed?{tests:"手测清单",logs:"运行日志",diagnosis:"启动诊断",scenes:"快照与重置"}:{logs:"运行日志",diagnosis:"启动诊断"};
  if (!Object.hasOwn(tabs,view.tab)) view.tab="logs";
  patch($("#tabs"),Object.entries(tabs).map(([key,name])=>Button(key,name,"ghost"+(view.tab===key?" running":""))).join(""));
  for (const id of ["tests","logs","diagnosis","scenes"]) $("#"+id).hidden=id!==view.tab;
  if (view.tab==="tests" && !reviewError) reviewPanel();
  if (view.tab==="tests" && reviewError) patch($("#tests"),esc(reviewError));
  if (view.tab==="scenes") {
    const disabled=!!activeAction||preparing||ws.running||ws.relocation.changed||!view.data.config.islandRepo;
    const options=(ws.snapshots||[]).map(s=>`<option value="${esc(s.id)}">${date(s.createdAt)} · v${esc(s.formatVersion)}${s.automatic?" · 自动保留":""}</option>`).join("");
    const box=$("#scenes"), old=box.dataset.ws===ws.id?box.querySelector("select")?.value:null;
    box.dataset.ws=ws.id;
    patch(box,`<p class="muted">${esc(meta.description)}</p>
     <div class="ws-actions">${Button("snapshot","创建快照","",disabled)}${Button("reset","重置场景","",disabled||!!meta.issue)}
      ${Button("open-snapshots","快照目录")}${Button("open-transactions","回收目录")}</div>
      <p class="muted small">${ws.running?"请先从 Island 托盘完全退出。":""}重置和还原会保留原场景，自动快照占用额外磁盘空间。</p>
      ${meta.issue?'<p class="warning">'+esc(meta.issue)+'</p>':""}
      <div class="ws-actions">${options?'<select aria-label="选择快照" class="select">'+options+'</select>'+Button("restore","还原选中快照","",disabled):"暂无快照"}
      <span class="spacer"></span>${Button("delete","移到回收目录","danger small",disabled)}</div>`);
    const select=box.querySelector("select");
    if (select && old && select.value!==old && [...select.options].some(o=>o.value===old)) select.value=old;
  }
  if (view.tab==="diagnosis") {
    const run=active() || runs.find(r=>r.workspaceId===ws?.id && (!ws?.managed || (ws.batch||ws.manifestId)===r.batch) && ["dev","built"].includes(r.kind));
    const d=run?.diagnostic;
    const tip=meta?.id==="broken"?"预期停留在启动引导页，请手动验证。":d?.code==="SQLITE_BUSY"?"请先退出其他占用此数据根的实例。":"请核对数据格式、目录和 profile 指针，再从托盘退出并重试。";
    patch($("#diagnosis"),`<p>${run?esc(date(run.startedAt)+" · "+run.label+(run.status==="running"?" · 进程运行中":" · 已退出")):"尚无启动记录"}</p>
      ${d?`<strong class="warning">${esc([d.stage,d.code,d.detail].filter(Boolean).join(" · "))}</strong><p>${tip}</p>`:run?"<p>本次运行未记录数据根错误，界面状态请在 Island 中确认。</p>":""}
      <div class="ws-actions">${ws?Button("open-startup","打开 startup.log"):""}${run?Button("related","查看运行日志"):""}</div>`);
    $("#diagnosis").dataset.run=run?.id||"";
  }
}
