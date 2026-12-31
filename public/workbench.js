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
function Button(key,label,style="ghost small",disabled=false,title="") {
  return `<button type="button" class="btn ${style}" data-key="${esc(key)}" ${disabled?"disabled":""} title="${esc(title||label)}">${esc(label)}</button>`;
}
const scenario = () => view.data.scenarios.find(s=>s.workspaceId===view.workspaceId);
const active = () => [view.data.dev.run,...view.data.dev.built.map(b=>b.run)].find(r=>r?.workspaceId===view.workspaceId);
function renderSidebar() {
  const {workspaces,scenarios,activeAction}=view.data;
  $("#wsCount").textContent=workspaces.length+" 个";
  function row(id,name,ws) {
    const generating=activeAction?.workspaceId===id;
    const state=generating?"生成中":!ws?"未生成":ws.running?(ws.devRunning?"开发版运行中":"构建版运行中"):ws.issues.length?"需要检查":ws.managed?"已生成":ws.rootPath.split(/[\\/]/).pop();
    return `<button class="ws-item ${view.workspaceId===id?"active":""}" data-key="ws" data-ws="${esc(id)}" aria-pressed="${view.workspaceId===id}">
      <span class="ws-name"><span class="dot ${!ws?"off":ws.running?"run":ws.issues.length?"bad":""}"></span>${esc(name)}</span>
      <span class="ws-root">${esc(state)}</span></button>`;
  }
  const available=scenarios.filter(s=>view.data.config.islandRepo || workspaces.some(w=>w.id===s.workspaceId));
  patch($("#wsList"),workspaces.filter(w=>!w.managed).map(w=>row(w.id,w.name,w)).join("")+
    (available.length?'<div class="sidebar-head muted small">测试场景</div>':"")+
    available.map(s=>row(s.workspaceId,s.name,workspaces.find(w=>w.id===s.workspaceId))).join(""));
}

function renderHeader() {
  const ws=selectedWorkspace(), meta=scenario(), el=$("#wsHeader");
  const {dev,built,preflight,preparing,activeAction}=view.data;
  const busy=!!activeAction||preparing;
  if (!ws) {
    if (!view.data.config.islandRepo) return patch(el,`<div class="ws-title"><h2>绑定开发工作区</h2></div>
      <p class="ws-desc">已选择 Island.exe。请在左侧新建工作区，绑定兼容的开发数据根和独立 profile。</p>`);
    return patch(el,meta?`<div class="ws-title"><h2>${esc(meta.name)}</h2><span class="badge">未生成</span></div>
      <div class="ws-desc">${esc(meta.description)}</div><div class="ws-actions">${Button("generate","生成场景","primary",busy||!!meta.issue)}</div>
      <span class="muted">${esc(meta.issue)}</span>`:"请选择一个测试场景，或在左侧新建工作区。");
  }
  const other=dev.running&&!ws.devRunning;
  const issues=ws.issues.map(i=>i.message);
  const locked=preparing || activeAction?.workspaceId===ws.id;
  const devError=[...issues,...preflight.devErrors,other?"开发端口正由「"+dev.run.workspaceName+"」使用":""].filter(Boolean).join("；");
  const builtError=[...issues,...preflight.builtErrors].join("；");
  const run=active();
  const status=run?.diagnostic?(meta?.id==="broken"?"预期的启动错误":"数据根打开失败"):run?(Date.now()-run.startedAt<2000?"启动中":ws.devRunning?"开发进程运行中":"构建进程运行中"):issues.length?"需要检查":meta?.id==="broken"?"预期数据库损坏":devError?(builtError?"暂不可启动":"仅构建版可用"):"可启动";
  const trouble=run?.diagnostic?"请查看启动诊断":!run?(view.data.config.islandRepo?devError:builtError):"";
  const paths=[["root","数据根",ws.rootPath],["profile","profile",ws.profileDir]].map(([key,label,file])=>
    `<div class="path-row"><span class="label">${label}</span><span class="value" title="${esc(file)}">${esc(file)}</span>${Button("open-"+key,"打开")}</div>`).join("");
  const coast='<svg class="coast" viewBox="0 0 216 82" fill="none" aria-hidden="true"><circle cx="152" cy="25" r="18" fill="currentColor" opacity=".14"/><path d="M14 55L40 48L61 47L82 37L103 38L129 25L163 46L184 48L207 56Z" fill="currentColor" opacity=".15"/><path d="M8 56L75 36L100 26L109 28L139 47L169 54L211 56" fill="currentColor" opacity=".24"/><path d="M11 56H208M29 60H78M92 60H140M164 60H193M52 65H111M122 65H159M78 70H125M89 35L93 11H99L103 29M92 11H100M94 10V6L96 4L98 6V10M71 40L103 29L122 44M52 21Q56 19 60 24Q63 19 68 19" stroke="currentColor"/></svg>';
  const more=el.querySelector("details")?.open && el.dataset.id===ws.id;
  el.dataset.id=ws.id;
  patch(el,`${coast}<div class="ws-title"><h2>${esc(ws.name)}</h2>
     <span class="badge ${run?"run":issues.length?"bad":""}">${status}</span></div>
     <div class="ws-desc">${esc(ws.rootPath.split(/[\\/]/).pop())} · 数据格式 v${esc(ws.manifest?.version??"?")}</div>
     <div class="ws-actions">
      ${run?Button("stop","停止实例","danger"):(view.data.config.islandRepo?Button("dev","▷  启动开发","primary",locked||!!devError,devError):"")+Button("built","启动构建版",view.data.config.islandRepo?"":"primary",locked||!!builtError,builtError||built.source)}
      ${view.data.config.islandRepo?Button("verify","运行 verify","ghost",busy):""}
      ${ws.issues.length?Button("relocate","重新定位","",busy||!!run):""}
     </div>
     ${trouble?`<div class="warning">${esc(trouble)}</div>`:""}
     <details ${more?"open":""}><summary>工作区详情</summary>
       <p class="muted small">${esc(ws.description)}</p>${paths}
       <div class="ws-actions">${!ws.issues.length?Button("relocate","重新定位","ghost small",!!run||busy):""}${Button("open-release","发布目录")}${Button("open-logs","运行日志")}${!ws.managed?Button("remove","从列表移除","ghost small",!!run||locked):""}</div>
     </details>`);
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
