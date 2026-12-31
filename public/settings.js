// A single path field for setup, workspace binding and relocation.
function pathField(name,label,tip,value,{required=false,locked=false,exe=false}={}) {
  const picker=window.islandLauncher?.choosePath && !locked ?
    Button("pick-"+name,"浏览","small"):"";
  return `<div class="location-row">
    <label for="path-${name}">${esc(label)}</label>
    <div><input class="input mono" id="path-${name}" name="${name}" autocomplete="off"
      spellcheck="false" value="${esc(value)}" ${required?"required":""} ${locked?"readonly":""}
      data-type="${exe?"exe":"directory"}" aria-describedby="${name}-tip">${picker}</div>
    <small class="muted" id="${name}-tip">${esc(tip)}</small>
  </div>`;
}

function openSettings(data) {
  const cfg=data.config;
  const panel=$("#setup");
  panel.hidden=false;
  panel.dataset.revision=data.configId;
  $(".layout").hidden=true;
  $("#settingsBtn").disabled=true;
  $("#settingsCancel").hidden=!cfg.configured;
  $("#setupTitle").textContent=cfg.configured?"本机路径":"设置 Island Launcher";
  $("#setupIntro").textContent="开发版从你选择的源码目录运行。仅使用构建版时，可以留空源码目录，直接选择 Island.exe。";
  $("#setupStatus").textContent=cfg.problem;
  $("#settingsFile").textContent=cfg.preferencesFile;
  $("#locationFields").innerHTML=[
    pathField("islandRepo","Island 源码目录","选择含 package.json 和 electron 文件夹的可信 Island 项目。",cfg.islandRepo),
    pathField("dataHome","Launcher 数据目录",cfg.homeLocked?"由 ISLAND_LAUNCHER_HOME 指定。":
      "可使用空目录，或选中换机后包含 .launcher、profiles、roots 的目录。",cfg.dataHome,{required:true,locked:cfg.homeLocked}),
    pathField("builtExe","构建版程序（可选）","指定 Island.exe，留空时使用源码目录下的 win-unpacked 或 dist。",cfg.builtExe,{exe:true}),
    pathField("nodeDir","Node.js 目录（可选）","包含 node.exe 和 npm.cmd。留空时使用系统 PATH。",cfg.nodeDir)
  ].join("");
  $("#locations input").focus();
}
function closeSettings() {
  $("#setup").hidden=true;
  $(".layout").hidden=false;
  $("#settingsBtn").disabled=false;
}

function openBinding(ws=null) {
  const form=$("#addWsForm");
  form.reset();
  form.dataset.id=ws?.id || "";
  form.dataset.revision=view.configId;
  $("#bindingTitle").textContent=ws?"重新定位 · "+ws.name:"新建工作区";
  $("#bindingHint").textContent=ws ?
    "请先完全退出 Island。核对下面的目录，保存时仅更新同一数据集的登记与 profile 指针。原数据根为 "+ws.rootPath :
    "绑定一份已有的 Island 开发数据根。" + (view.data.config.islandRepo ?
      "需要全新的测试数据时，请在侧栏选择空态场景。" : "仅运行构建版时，请先准备一份兼容的开发数据。");
  $("#nameField").hidden=$("#descField").hidden=!!ws;
  $("#fName").required=!ws;
  $("#saveWs").textContent=ws?"确认重新定位":"创建";
  $("#bindingPaths").innerHTML=
    pathField("rootPath","开发数据根","选择含 .island 和 Notes 的完整数据目录。",ws?.relocation.rootPath||"",{required:true,locked:ws?.managed})+
    pathField("profileDir","开发 profile",ws?"核对 data-root.json 所在的目录。":"可留空，将在 Launcher 数据目录下创建独立 profile。",ws?.relocation.profileDir||"",{required:!!ws,locked:ws?.managed});
  $("#devBinding").hidden=!!ws || !view.device;
  $("#modal").classList.remove("hidden");
  (ws?form.elements.rootPath:$("#fName")).focus();
}
function bindSettings() {
  for (const node of [$("#locations"),$("#addWsForm")]) {
    node.addEventListener("click",async event=>{
      const key=event.target.closest("[data-key]")?.dataset.key;
      if (!key?.startsWith("pick-")) return;
      const input=node.elements.namedItem(key.slice(5));
      try {
        const file=await window.islandLauncher.choosePath(input.dataset.type);
        if (file) { input.value=file; input.focus(); }
      } catch(error) { toast(error.message); }
    });
  }
  $("#settingsBtn").onclick=async()=>{
    try { openSettings(await api("/api/settings")); }
    catch(error) { toast(error.message); }
  };
  $("#settingsCancel").onclick=()=>{closeSettings(); refreshState();};
  $("#locations").onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const values=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,value.trim()]));
    if (values.dataHome!==view.data?.config.dataHome && view.data?.config.configured &&
        !confirm("切换后将显示目标目录的工作区、快照和历史记录。原目录会保留，确认切换？")) return;
    $("#settingsSave").disabled=true;
    try {
      const result=await api("/api/settings",{method:"POST",body:{...values,confirm:true},revision:$("#setup").dataset.revision});
      ++view.request;
      view.configId=result.configId;
      view.data=null;
      view.workspaceId=null;
      closeSettings();
      choose(null);
      toast("本机路径已保存",true);
    } catch(error) { $("#setupStatus").textContent=error.message; }
    finally { $("#settingsSave").disabled=false; }
  };
  $("#addWsBtn").onclick=()=>openBinding();
  $("#useDev").onclick=()=>{
    const form=$("#addWsForm");
    form.elements.profileDir.value=view.device.profileDir;
    form.elements.rootPath.value=view.device.rootPath;
    if (!$("#fName").value) $("#fName").value="默认开发";
  };
  const close=()=>$("#modal").classList.add("hidden");
  $("#cancelAdd").onclick=close;
  $("#modal").onclick=e=>{if(e.target===$("#modal"))close();};
  document.addEventListener("keydown",e=>{
    if(e.key!=="Escape")return;
    if(!$("#modal").classList.contains("hidden"))close();
    else if(!$("#setup").hidden && !$("#settingsCancel").hidden)closeSettings();
  });
  $("#addWsForm").onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const id=form.dataset.id;
    const url="/api/workspaces"+(id?"/"+encodeURIComponent(id)+"/relocate":"");
    const body=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,value.trim()]));
    $("#saveWs").disabled=true;
    try {
      const {workspace}=await api(url,{method:"POST",body,revision:form.dataset.revision});
      close();
      toast((id?"已重新定位":"已创建工作区")+"「"+workspace.name+"」",true);
      choose(workspace.id);
    } catch(error) { toast(error.message); }
    finally { $("#saveWs").disabled=false; }
  };
}
