import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { launcherDir, readJson, runsDir, writeJson } from "../src/config.mjs";
import { checkTarget, restoreSnapshot, recover, staging } from "../src/scenarioStorage.mjs";
import { SCENARIOS, generatorIssue } from "../src/scenarios.mjs";
import { addWorkspace, loadWorkspaces, removeWorkspace, saveWorkspaces, ROOT_LAYOUT } from "../src/workspaces.mjs";
import { review } from "../src/reviews.mjs";
import { readRunLog } from "../src/runner.mjs";

const parent=fs.realpathSync.native(os.tmpdir());
const home=fs.mkdtempSync(path.join(parent,"launcher-verify-"));
const cfg={dataHome:home,islandRepo:path.join(home,"source")};
const old=process.env.ISLAND_LAUNCHER_HOME;
process.env.ISLAND_LAUNCHER_HOME=home;
try {
  const meta=SCENARIOS[0];
  const root=path.join(home,"roots",meta.dir);
  const profile=path.join(home,"profiles","island-dev-"+meta.id);
  const id=randomUUID();
  const ws={id:meta.workspaceId,scenario:meta.id,managed:true,rootPath:root,profileDir:profile,manifestId:id};
  assert(generatorIssue(cfg,meta));
  assert.throws(()=>restoreSnapshot(cfg,meta,"../other"));
  assert.throws(()=>checkTarget(cfg,meta,true));
  const ordinary=path.join(home,"other");
  writeJson(path.join(ordinary,".island/manifest.json"),{id:randomUUID(),format:"island",status:"ready"});
  const normal=addWorkspace(cfg,{name:"ordinary",rootPath:ordinary});
  removeWorkspace(cfg,normal.id);
  assert.equal(loadWorkspaces(cfg).length,0);
  assert(fs.existsSync(path.join(normal.profileDir,"data-root.json")));

  // Simulate interruption just after the old directory moved, before the replacement.
  const tmp=staging(cfg);
  const backup=path.join(home,"snapshots",meta.workspaceId,tmp.id,"root");
  fs.mkdirSync(tmp.root,{recursive:true});
  for (const dir of ROOT_LAYOUT) fs.mkdirSync(path.join(backup,dir),{recursive:true});
  for (const file of ["session.lock","app.db"]) fs.writeFileSync(path.join(backup,".island",file),"fixture");
  writeJson(path.join(backup,".island","manifest.json"),{format:"island",status:"ready",id,version:7});
  saveWorkspaces([ws]);
  writeJson(path.join(launcherDir(),"pending-swap.json"),{previous:id,tx:tmp.id,scenario:meta.id,id:randomUUID()});
  recover(cfg,SCENARIOS);
  assert.equal(readJson(path.join(profile,"data-root.json")).id,id);
  assert.equal(fs.readFileSync(path.join(root,".island/app.db"),"utf8"),"fixture");
  assert.throws(()=>checkTarget(cfg,meta,false));
  assert.throws(()=>removeWorkspace(cfg,ws.id));
  assert.throws(()=>addWorkspace(cfg,{name:"conflict",rootPath:root}));

  for (const scenario of SCENARIOS) {
    const workspace={...ws,id:scenario.workspaceId,batch:randomUUID()};
    const run={id:"r-example",kind:"built",workspaceId:workspace.id,batch:workspace.batch,source:{version:"1.0",revision:"demo"}};
    const read=change=>review(cfg,workspace,scenario,[run],change);
    const first=read()[0];
    const keys=first.items.map(i=>i.key);
    assert(keys.every(Boolean) && new Set(keys).size===keys.length);
    read({id:first.id,key:keys[0],status:"fail",note:"示例"});
    assert.equal(read()[0].items[0].note,"示例");
    run.source.version="1.1";
    const next=read();
    assert.equal(next[0].items[0].status,"pending");
    assert.equal(next[1].items[0].status,"fail");
    assert.throws(()=>read({id:first.id,newRound:true}));
  }
  const log="a".repeat(512*1024-1)+"跨块中文"+"b".repeat(512*1024)+"末尾";
  writeJson(path.join(runsDir(),"r-example.json"),{status:"done"});
  fs.writeFileSync(path.join(runsDir(),"r-example.log"),log);
  let output="",cursor=0;
  for(let i=0;i<5;i++){
    const chunk=readRunLog("r-example",cursor);
    output+=chunk.log;
    cursor=chunk.nextOffset;
    if (!chunk.more) break;
  }
  assert(output===log && cursor===Buffer.byteLength(log),"日志跨块读取失败");
  console.log("临时目录回归检查通过 · 工作区移除、操作保护、中断回退、手测续填、跨块中文日志");
} finally {
  if (old===undefined) delete process.env.ISLAND_LAUNCHER_HOME;
  else process.env.ISLAND_LAUNCHER_HOME=old;
  const check=fs.realpathSync.native(home);
  if (check===home && path.dirname(check)===parent && path.basename(check).startsWith("launcher-verify-")) {
    fs.rmSync(check,{recursive:true,force:true});
  }
}
