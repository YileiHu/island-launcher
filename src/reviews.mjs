import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { launcherDir,readJson,writeJson } from "./config.mjs";
import { project } from "./preflight.mjs";

const keys = {
  empty:["notes","libraries","growth","issues"],
  dirty:["issues","canvas","pdf","readonly","encoding","attachments","links"],
  broken:["startup","choices","manifest","different-id","same-id"],
};

export function review(cfg,ws,meta,runs,change) {
  const file=path.join(launcherDir(),"reviews",meta.workspaceId+".json");
  const saved=readJson(file);
  if (!Array.isArray(saved) && fs.existsSync(file)) throw Error("手测记录损坏，已停止写入");
  const rounds=saved || [];
  const batch=ws.batch || ws.manifestId;
  const launch=runs.find(r=>r.workspaceId===ws.id && ["dev","built"].includes(r.kind) && r.batch===batch);
  const source=launch?.kind==="built" ? launch.source : project(cfg.islandRepo);
  const version=source?.version || "未知版本";
  const revision=source?.revision || "未知修订";
  const mode=launch?.kind==="built"?"构建版":"开发版";
  const signature=JSON.stringify([batch,version,revision,mode,source?.builtAt ?? launch?.buildPath,meta.checklist]);
  const fresh=()=>({
    id:randomUUID(),signature,batch,version,revision,mode,dirty:source?.dirty,
    runId:launch?.id,createdAt:Date.now(),
    items:meta.checklist.map((label,i)=>({key:keys[meta.id][i],label,status:"pending",note:""})),
  });
  let current=rounds[0];
  let modified=false;
  if (!current || current.signature!==signature) {
    if (rounds.length && rounds[0].items.every(item=>item.status==="pending" && !item.note) && !rounds[0].manual) rounds.shift();
    rounds.unshift(current=fresh());
    modified=true;
  }
  if (change) {
    if (change.id!==current.id) throw Error("手测轮次已变化，请刷新后重新标记");
    if (change.newRound) {
      current.manual=true;
      rounds.unshift(current={...fresh(),manual:true});
    } else {
      const item=current.items.find(row=>row.key===change.key);
      if (!item || !["pending","pass","fail"].includes(change.status)) throw Error("检查项无效");
      Object.assign(item,{status:change.status,note:String(change.note || "").slice(0,500),runId:launch?.id,updatedAt:Date.now()});
      current.runId=launch?.id;
    }
    modified=true;
  }
  if (modified) writeJson(file,rounds);
  return rounds;
}
