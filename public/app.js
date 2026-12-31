const $ = sel => document.querySelector(sel);
const shellMode = Boolean(window.islandLauncher?.shell);
const relaunchHint = shellMode ? "重新打开 Island 启动器即可恢复" : "重新双击 start.cmd 即可恢复";
const clientId = globalThis.crypto?.randomUUID?.() || `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
let connectionLost = false;

const view = {
  data: null,
  workspaceId: null,tab:null,round:null,all:false,
  request:0,
  runId: null,
  logOffset: 0,
  logTimer: null,
  logToken: 0,
};

const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

async function api(path, options = {}) {
  const init = { method: options.method || "GET", headers: {} };
  if (options.revision || view.configId) init.headers["x-launcher-config"]=options.revision || view.configId;
  if (options.body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, init);
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) throw new Error(data?.error || `请求失败（${res.status}）`);
  return data;
}

let toastTimer = null;
function toast(message, ok = false) {
  const el = $("#toast");
  el.textContent = message;
  el.className = `toast${ok ? " ok" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 4200);
}

function selectedWorkspace() {
  return view.data?.workspaces.find(ws => ws.id === view.workspaceId) || null;
}

function runStatusText(run) {
  if (!run) return { text: "", cls: "" };
  if (run.status === "running") return { text: `运行中… ${((Date.now() - run.startedAt) / 1000).toFixed(0)}s`, cls: "run" };
  const secs = ((run.endedAt - run.startedAt) / 1000).toFixed(1);
  if (run.status === "done") return { text: `完成（exit 0）· ${secs}s`, cls: "ok" };
  if (run.status === "stopped") return { text: `已停止 · ${secs}s`, cls: "" };
  return { text: `失败（exit ${run.exitCode ?? "?"}）· ${secs}s`, cls: "bad" };
}

function renderPreflight() {
  const pre = view.data.preflight;
  const items = pre?.items || [];
  const errors = items.filter(i=>i.level==="error").length;
  const warnings = items.filter(i=>i.level==="warn").length;
  const status = $("#checkStatus");
  status.className = errors ? "bad" : warnings ? "warn" : items.length ? "ok" : "muted";
  status.textContent = [errors && errors+" 项异常", warnings && warnings+" 项提示"].filter(Boolean).join(" · ")
    || (items.length ? "全部通过" : "暂无检查项");
  const source = $("#buildSource");
  source.textContent = source.title = view.data.built.reason || view.data.built.source;
  patch($("#preflightList"),items.map(item => {
    const mark = item.level === "warn" ? "!" : item.ok ? "✓" : "×";
    return `<li>
      <span class="check-mark ${esc(item.level)}">${mark}</span>
      <span class="check-text">
        <span class="check-label">${esc(item.label)}</span>
        <span class="check-detail" title="${esc(item.detail)}">${esc(item.detail)}</span>
      </span>
    </li>`;
  }).join("") || `<li class="check-detail">暂无检查项</li>`);
  const git = pre?.git;
  const gitInfo = $("#gitInfo");
  gitInfo.textContent = gitInfo.title = git?.repo ? `${git.branch.split("...")[0]}${git.dirty ? ` · ${git.dirty} 个改动` : " · 干净"}` : "";
  $(".branch").hidden = !git?.repo;
}

function renderActions() {
  const active = view.data.activeAction;
  const groups = view.data.actions || [];
  patch($("#actions"),groups.map(group => `
    <div class="action-group">
      <h3>${esc(group.label)}</h3>
      <div class="action-grid">
        ${group.actions.map(action => `
          <button class="action-btn${active?.script === action.script ? " running" : ""}" data-script="${esc(action.script)}" ${active ? "disabled" : ""} title="${esc(action.desc)}">
            <span class="a-label">${esc(action.label)}</span>
            <span class="a-desc">${esc(action.desc || action.script)}</span>
          </button>`).join("")}
      </div>
    </div>`).join("") || `<div class="check-detail">未读取到 Island 的 package.json scripts</div>`);
}

function resetLog(runId) {
  view.runId = runId;
  view.logOffset = 0;
  view.logToken++;
  clearTimeout(view.logTimer);
  view.logTimer = null;
  const log = $("#logView");
  log.textContent = "";
  log.hidden = !runId;
  $("#emptyLogs").hidden = !!runId;
  if (runId) loadLog(view.logToken);
}

async function loadLog(token) {
  if (token !== view.logToken || !view.runId) return;
  const runId = view.runId;
  try {
    const data = await api(`/api/runs/${encodeURIComponent(runId)}/log?offset=${view.logOffset}`);
    if (token !== view.logToken) return;

    if (data.log) {
      const el = $("#logView");
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      el.appendChild(document.createTextNode(data.log));
      if (nearBottom) el.scrollTop = el.scrollHeight;
    }
    view.logOffset = data.nextOffset;
    const status = runStatusText(data);
    const pill = $("#runStatus");
    pill.textContent = status.text;
    pill.className = `status-pill ${status.cls}`;
    $("#stopRunBtn").classList.toggle("hidden", data.status !== "running");
    if (data.more) {
      view.logTimer = setTimeout(() => loadLog(token), data.log.length>100000?0:450);
    }
  } catch (error) {
    if (token !== view.logToken) return;
    view.logTimer = setTimeout(() => loadLog(token), 1200);
  }
}

async function act(fn, okMessage) {
  try {
    await fn();
    if (okMessage) toast(okMessage, true);
    await refreshState();
  } catch (error) {
    toast(error.message || String(error));
  }
}


function visibleRuns() {
  return view.data.runs.filter(r=>view.all || !r.workspaceId || r.workspaceId===view.workspaceId);
}
function renderRuns() {
  const runs=visibleRuns();
  const select=$("#runSelect");
  if (!runs.some(r=>r.id===view.runId)) {
    const id=active()?.id || runs.find(r=>r.status==="running")?.id || runs[0]?.id || null;
    if (view.runId!==id) resetLog(id);
  }
  patch(select,runs.map(r=>`<option value="${esc(r.id)}">${esc(date(r.startedAt)+" · "+r.label)}</option>`).join("")||'<option value="">选择运行记录</option>');
  if (view.runId && select.value!==view.runId) select.value=view.runId;
  select.disabled=!runs.length;
  $("#historyLabel").textContent=view.all?"返回当前工作区":"全部历史";
  const run=runs.find(r=>r.id===view.runId);
  const status=runStatusText(run);
  $("#runStatus").textContent=status.text;
  $("#runStatus").className="status-pill "+status.cls;
  $("#stopRunBtn").classList.toggle("hidden",run?.status!=="running");
}
function switchTab(tab) {
  view.tab=tab;
  renderDeck();
  renderRuns();
}
function showTools(open) {
  $("#tools").classList.toggle("hidden",!open);
  $("#toolsBtn").classList.toggle("running",open);
  $("#wsHeader").hidden=open;
  $("#checks").hidden=open;
  $(".deck").hidden=open;
  $(".content").scrollTop=0;
}
function choose(id) {
  $(".content").inert=true;
  view.workspaceId=id;
  view.tab=null;
  view.round=null;
  view.all=false;
  resetLog(null);
  showTools(false);
  refreshState();
}

async function refreshState(force=false) {
  const nonce=++view.request;
  view.loading=true;
  try {
    const params=new URLSearchParams({client:clientId,workspaceId:view.workspaceId||""});
    if (force) params.set("force","1");
    const data=await api("/api/state?"+params);
    if (nonce!==view.request) return;
    if (connectionLost) toast("已重新连接启动器",true);
    connectionLost=false;
    if (view.configId && view.configId!==data.configId) {
      location.reload();
      return;
    }
    view.configId=data.configId;
    $("#version").textContent="v"+data.version;
    $("#showcaseBtn").disabled=!data.config.configured || !data.config.islandRepo;
    $("#repoPath").hidden=!data.config.configured || !data.config.islandRepo;
    $("#dataHome").hidden=!data.config.configured;
    if (!data.config.configured) {
      view.data=data;
      if ($("#setup").hidden) openSettings(data);
      return;
    }
    if (!view.data?.config.configured) {
      $(".layout").hidden=!$("#setup").hidden;
      view.workspaceId=localStorage.getItem("lastWs:"+data.config.dataHome) || localStorage.getItem("lastWs");
    }
    view.device=data.device;
    $("#toolsBtn").hidden=!data.config.islandRepo;
    $(".content").inert=false;
    if (view.data?.reviews?.[0]?.batch!==data.reviews?.[0]?.batch) view.round=null;
    view.data=data;
    const placeholder=data.config.islandRepo && data.scenarios.some(s=>s.workspaceId===view.workspaceId);
    if (!placeholder && !selectedWorkspace()) view.workspaceId=data.workspaceId||(data.config.islandRepo?data.scenarios[0].workspaceId:"");
    localStorage.setItem("lastWs:"+data.config.dataHome,view.workspaceId);
    if (!view.tab) view.tab=selectedWorkspace()?.managed?"tests":"logs";
    $("#version").textContent="v"+data.version;
    $("#repoLabel").textContent=data.config.islandRepo;
    $("#dataLabel").textContent=data.config.dataHome;
    $("#repoPath").title="打开 Island 仓库 · "+data.config.islandRepo;
    $("#dataHome").title="打开数据目录 · "+data.config.dataHome;
    $("#projectInfo").textContent=!data.config.islandRepo?"独立构建版":"Island "+(data.preflight.git.version||"—")+" · 数据格式 v"+(data.preflight.schema||"?");
    $("#alert").classList.toggle("hidden",!data.recoveryError);
    $("#alert").textContent=data.recoveryError;
    renderSidebar();
    renderHeader();
    renderPreflight();
    renderActions();
    renderDeck();
    renderRuns();
  } catch(error) {
    if (nonce!==view.request) return;
    if (!connectionLost) toast(error.message+"。"+relaunchHint);
    connectionLost=true;
  } finally { if(nonce===view.request)view.loading=false; }
}

const post=(path,body={})=>api(path,{method:"POST",body});
const openDir=target=>act(()=>post("/api/open",{target,workspaceId:view.workspaceId}));
function follow(id) {
  showTools(false);
  view.tab="logs";
  resetLog(id);
}
function stop(id) {
  if (id && confirm("请优先从 Island 托盘正常退出，确保写入完成。强制停止进程树可能丢失未保存内容，仍要强制停止？")) {
    act(()=>post("/api/runs/"+encodeURIComponent(id)+"/stop",{confirm:id}));
  }
}
function runScript(script) {
  act(async()=>{
    const {run}=await post("/api/actions/"+encodeURIComponent(script)+"/run");
    follow(run.id);
  });
}
$("#wsList").addEventListener("click",event=>{
  const row=event.target.closest("[data-ws]");
  if (row) choose(row.dataset.ws);
});
$("#tabs").onclick=e=>{
  const key=e.target.closest("[data-key]")?.dataset.key;
  if(key) switchTab(key);
};
$(".content").addEventListener("click",event=>{
  const key=event.target.closest("[data-key]")?.dataset.key;
  if (!key || !view.data || event.target.closest("#tests,#tabs")) return;
  const id=view.workspaceId;
  const ws=selectedWorkspace();
  const url="/api/workspaces/"+encodeURIComponent(id);
  if(key.startsWith("open-")) return openDir(key.slice(5));
  if(key==="related") {resetLog($("#diagnosis").dataset.run);switchTab("logs");return;}
  if(key==="relocate") return openBinding(ws);
  if(key==="verify") return runScript("verify");
  if(key==="stop") return stop(active()?.id);
  if(key==="built"||key==="dev") {
    if(key==="built" && !view.data.built.known && !confirm("此构建来源未知，无法核实数据格式。建议先重新构建。仍要启动？")) return;
    return act(async()=>{
      const {run}=await post(key==="dev"?"/api/launch":"/api/launch-built",{workspaceId:id,allowUnknown:key==="built" && !view.data.built.known});
      if(view.workspaceId===id) follow(run.id);
    });
  }
  if(key==="remove"||key==="delete") {
    const recycle=key==="delete";
    if(!confirm((recycle?"将场景、profile 和所有快照移到本地回收目录？":"仅移除登记，保留磁盘上的全部文件？")+"\n"+ws.name+"\n"+ws.rootPath)) return;
    return act(async()=>{
      await api(url+(recycle?"?delete=1":""),{method:"DELETE"});
      if(view.workspaceId===id) {view.workspaceId=null;view.tab=null;resetLog(null);}
    },recycle?"已移到 .launcher/transactions":"已移除登记");
  }
  if(key==="generate"||key==="reset") {
    if(key==="reset"&&!confirm("重置「"+ws.name+"」并自动保留原场景快照？")) return;
    const path=key==="reset"?url+"/reset":"/api/scenarios/"+scenario().id+"/generate";
    return act(async()=>{
      const {run}=await post(path);
      if(view.workspaceId===id) follow(run.id);
    });
  }
  if(key==="snapshot") return act(()=>post(url+"/snapshot"),"已创建快照");
  if(key==="restore") {
    const select=$("#scenes select");
    if(!select?.value||!confirm("还原「"+ws.name+"」至 "+select.selectedOptions[0].text+"？当前场景将自动保留为快照。")) return;
    view.round=null;
    return act(()=>post(url+"/restore",{snapshotId:select.value}),"已还原快照");
  }
});
bindReviews();
$("#actions").onclick=e=>{
  const button=e.target.closest("[data-script]");
  if(button) runScript(button.dataset.script);
};
$("#toolsBtn").onclick=()=>showTools($("#tools").classList.contains("hidden"));
$("#closeTools").onclick=()=>showTools(false);
$("#historyBtn").onclick=()=>{view.all=!view.all; renderRuns();};
$("#runSelect").onchange=e=>resetLog(e.target.value);
$("#stopRunBtn").onclick=()=>stop(view.runId);
$("#refreshBtn").onclick=()=>refreshState(true);
$("#repoPath").onclick=()=>openDir("repo");
$("#dataHome").onclick=()=>openDir("dataHome");
$("#shutdownBtn").onclick=async()=>{
  try {
    const status=await api("/api/status");
    if(status.active.length || status.preparing) return toast("请从 Island 托盘完全退出实例，并等待任务结束。"+status.active.join("、"));
    if(!confirm("退出启动器和控件预览？")) return;
    await post("/api/shutdown");
    if(!shellMode) document.body.textContent="启动器已退出，可以关闭此页面。";
  } catch(error) {toast(error.message);}
};

if (window.islandLauncher?.openShowcase) {
  $("#showcaseForm").addEventListener("submit", async event => {
    event.preventDefault();
    const btn = $("#showcaseBtn");
    btn.disabled = true;
    $("#showcaseLabel").textContent = "打开中…";
    try {
      const result = await window.islandLauncher.openShowcase();
      if (!result?.ok) throw new Error(result?.error || "无法打开控件预览");
    } catch (error) {
      toast(error?.message || String(error));
    } finally {
      btn.disabled = false;
      $("#showcaseLabel").textContent = "Showcase";
    }
  });
}

window.addEventListener("pagehide", () => {
  try {
    navigator.sendBeacon("/api/ui/close", new Blob([JSON.stringify({ clientId })], { type: "application/json" }));
  } catch { /* ignore */ }
});

bindSettings();
refreshState();
setInterval(()=>{ if (!view.loading) refreshState(); }, 2500);
