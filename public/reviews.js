// 手测记录局部更新。轮询时保留未提交的输入和用户选择的历史轮次。
function reviewPanel() {
  const el=$("#tests");
  const {reviews,reviewError}=view.data;
  if (!reviews.length) return patch(el,esc(reviewError || "暂无手测记录"));
  const current=reviews[0];
  const round=reviews.find(r=>r.id===view.round) || current;
  const readonly=current!==round;
  const items=round.items;
  const count=status=>items.filter(i=>i.status===status).length;
  const select=reviews.map(r=>`<option value="${esc(r.id)}" ${r===round?"selected":""}>${r===current?"本轮":"历史"} · ${date(r.createdAt)} · ${esc(r.mode)} ${esc(r.version)}</option>`).join("");
  const fields=items.map((item,index)=>`
    <div class="case-row" data-item="${esc(item.key)}">
      <label for="check-${index}">${esc(item.label)}</label>
      <select id="check-${index}" class="select" ${readonly?"disabled":""}>
        ${Object.entries({pending:"待测",pass:"通过",fail:"失败"}).map(([key,name])=>`<option value="${key}" ${item.status===key?"selected":""}>${name}</option>`).join("")}
      </select>
      ${item.status==="fail"||item.note?`<input class="input" maxlength="500" aria-label="手测备注" placeholder="记录复现步骤或报错，离开输入框时保存" value="${esc(item.note)}" ${readonly?"readonly":""}>`:""}
    </div>`).join("");
  if (el.querySelector("input:focus") && el.dataset.ws===view.workspaceId && el.dataset.round===round.id) return;
  el.dataset.ws=view.workspaceId;
  el.dataset.round=round.id;
  patch(el,`<div class="ws-actions">
    <select class="select" data-round aria-label="手测轮次">${select}</select>
    <span class="badge">通过 ${count("pass")} / ${items.length} · 失败 ${count("fail")}</span>
    ${Button("copy","复制摘要")}${Button("new","新一轮")}
    </div><p class="muted small">${esc(round.revision)}${round.dirty?" · 含未提交改动":""}${readonly?" · 历史只读":""}
    ${round.runId?Button("related","查看关联运行"):""}</p>${fields}`);
}

function bindReviews() {
  const panel=$("#tests");
  const selected=()=>view.data.reviews.find(r=>r.id===panel.dataset.round);
  const submit=change=>{
    const ws=panel.dataset.ws;
    const id=change.newRound?view.data.reviews[0].id:panel.dataset.round;
    return act(async()=>{
      const result=await api("/api/workspaces/"+encodeURIComponent(ws)+"/review",{method:"POST",body:{...change,id}});
      if (ws!==view.workspaceId || view.data.reviews[0]?.id!==id) return;
      if (change.newRound) view.round=null;
      view.data.reviews=result.reviews;
      reviewPanel();
    });
  };
  panel.addEventListener("change",event=>{
    const field=event.target;
    if (field.hasAttribute("data-round")) {
      view.round=field.value===view.data.reviews[0].id?null:field.value;
      reviewPanel();
      return;
    }
    const row=field.closest("[data-item]");
    if (row) submit({key:row.dataset.item,status:row.querySelector("select").value,note:row.querySelector("input")?.value || ""});
  });
  panel.addEventListener("click",event=>{
    const action=event.target.closest("[data-key]")?.dataset.key;
    const r=selected();
    if (!r) return;
    if (action==="new" && confirm("将当前轮次留在历史中，开始新一轮手测？")) submit({newRound:true});
    if (action==="related") {
      view.all=true;
      resetLog(r.runId);
      switchTab("logs");
    }
    if (action==="copy") {
      const failed=r.items.filter(i=>i.status==="fail");
      const lines=[selectedWorkspace().name+" · "+r.mode+" "+r.version+" · "+r.revision,
        "通过 "+r.items.filter(i=>i.status==="pass").length+"/"+r.items.length+" · 失败 "+failed.length,
        ...failed.map(i=>i.label+(i.note?" — "+i.note:""))];
      act(()=>navigator.clipboard.writeText(lines.join("\n")),"已复制手测摘要");
    }
  });
}
