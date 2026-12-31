import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { Readable } from "node:stream";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { launcherDir, preferencesFile, readJson, setDataHome, writeJson } from "../src/config.mjs";
import { loadConfig, saveConfig, validateLocations, npmEnv, deviceDev } from "../src/locations.mjs";
import { SCENARIOS } from "../src/scenarios.mjs";
import { builtLaunchInfo } from "../src/runner.mjs";
import { inspectWorkspace, loadWorkspaces, relocateWorkspace, ROOT_LAYOUT, saveWorkspaces } from "../src/workspaces.mjs";

const parent=fs.realpathSync.native(os.tmpdir());
const temp=fs.mkdtempSync(path.join(parent,"island-locations-"));
const keys=["LOCALAPPDATA","APPDATA","ISLAND_LAUNCHER_HOME","ISLAND_LAUNCHER_PORT"];
const before=new Map(keys.map(key=>[key,process.env[key]]));
try {
  process.env.LOCALAPPDATA=path.join(temp,"Local");
  process.env.APPDATA=path.join(temp,"Roaming");
  delete process.env.ISLAND_LAUNCHER_HOME;
  delete process.env.ISLAND_LAUNCHER_PORT;
  setDataHome(null);
  const repo=path.join(temp,"模拟 源码");
  const old=path.join(temp,"原始目录");
  const home=path.join(temp,"新电脑","工作 区");
  const builtExe=path.join(temp,"Installed","Island.exe");
  const nodeDir=path.join(temp,"Program Files","nodejs");
  const initial=loadConfig();
  assert(!initial.configured && !fs.existsSync(initial.dataHome));
  assert.throws(()=>saveConfig({islandRepo:repo,dataHome:home}));
  assert(!fs.existsSync(preferencesFile()));
  writeJson(preferencesFile(),{dataHome:123});
  assert(!loadConfig().configured,"损坏的配置应退回设置页");
  for (const file of [path.join(repo,"electron/main.ts"),builtExe,path.join(nodeDir,"node.exe"),path.join(nodeDir,"npm.cmd")]) {
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,"fixture");
  }
  fs.writeFileSync(path.join(repo,"electron/database.ts"),"export const ROOT_SCHEMA = 7;");
  writeJson(path.join(repo,"package.json"),{name:"island",scripts:{"electron:dev":"vite"}});
  assert.throws(()=>validateLocations({islandRepo:repo,dataHome:path.join(repo,"state")},{create:true}));
  assert.throws(()=>saveConfig({islandRepo:repo,dataHome:home,nodeDir:repo}));
  assert.throws(()=>saveConfig({islandRepo:repo,dataHome:"relative"}));
  // Exercise first-use HTTP semantics with an in-memory request. No HTTP listener or child process.
  const {handleApi}=await import("../server.mjs");
  const request=async (route,revision,body,origin="http://127.0.0.1:5199")=>{
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
    req.method=body?"POST":"GET";
    req.headers={host:"127.0.0.1:5199",origin,"x-launcher-config":revision};
    let result;
    await handleApi(req,{writeHead(status){this.status=status;},end(data){result={status:this.status,...JSON.parse(data)};}},new URL(route,"http://127.0.0.1:5199"));
    return result;
  };
  const first=await request("/api/state");
  assert.equal(first.config.configured,false);
  const settings={confirm:true,dataHome:home,builtExe};
  assert.equal((await request("/api/settings",first.configId,settings,"http://example.invalid")).status,403);
  await assert.rejects(request("/api/workspaces",first.configId,{}),{status:409});
  const updated=await request("/api/settings",first.configId,settings);
  assert(updated.config.configured && updated.configId!==first.configId);
  await assert.rejects(request("/api/settings",first.configId,settings),{status:409});
  const state=await request("/api/state");
  assert.equal(state.built.command,builtExe);
  assert.deepEqual(state.preflight.builtErrors,[]);
  assert(state.preflight.devErrors.length>0);
  assert.deepEqual(state.actions,[]);
  assert.deepEqual(state.workspaces,[]);
  const cfg=saveConfig({islandRepo:repo,dataHome:home,nodeDir});
  assert.equal(loadConfig().islandRepo,repo);
  assert.equal(launcherDir(),path.join(home,".launcher"));
  const env=npmEnv(cfg);
  assert(env[Object.keys(env).find(k=>k.toLowerCase()==="path")].startsWith(nodeDir+path.delimiter));
  const installed=saveConfig({dataHome:home,builtExe});
  assert.equal(builtLaunchInfo(installed).command,builtExe);
  assert.equal(loadConfig().islandRepo,"");
  assert.throws(()=>saveConfig({dataHome:home,builtExe:repo}));
  assert.equal(loadConfig().builtExe,builtExe);

  const meta=SCENARIOS[0];
  const id=randomUUID();
  const ws={id:meta.workspaceId,managed:true,scenario:meta.id,manifestId:id,
    rootPath:path.join(old,"roots",meta.dir),profileDir:path.join(old,"profiles","island-dev-"+meta.id)};
  saveWorkspaces([ws]);
  const relocated=inspectWorkspace(cfg,ws).relocation;
  assert(relocated.changed);
  assert.equal(relocated.rootPath,path.join(home,"roots",meta.dir));
  for (const part of ROOT_LAYOUT) fs.mkdirSync(path.join(relocated.rootPath,part),{recursive:true});
  fs.writeFileSync(path.join(relocated.rootPath,".island/app.db"),"fixture");
  const pointer=path.join(relocated.profileDir,"data-root.json");
  const manifest=path.join(relocated.rootPath,".island/manifest.json");
  writeJson(pointer,{root:ws.rootPath,id});
  writeJson(manifest,{format:"island",status:"ready",version:7,id:randomUUID()});
  assert.throws(()=>relocateWorkspace(cfg,ws.id,relocated,meta));
  assert.equal(readJson(pointer).root,ws.rootPath);
  assert.equal(loadWorkspaces(cfg)[0].rootPath,ws.rootPath);
  writeJson(manifest,{format:"island",status:"ready",version:7,id});
  const legacy={...ws};
  delete legacy.manifestId;
  saveWorkspaces([legacy]);
  writeJson(pointer,{root:path.join(old,"unrelated"),id});
  assert.throws(()=>relocateWorkspace(cfg,ws.id,relocated,meta));
  assert.equal(readJson(pointer).root,path.join(old,"unrelated"));
  writeJson(pointer,{root:ws.rootPath,id});
  const result=relocateWorkspace(cfg,ws.id,relocated,meta);
  assert.equal(readJson(result.backup).original.root,ws.rootPath);
  assert.equal(readJson(pointer).root,relocated.rootPath);
  assert.equal(inspectWorkspace(cfg,loadWorkspaces(cfg)[0]).issues.length,0);
  assert(!fs.existsSync(old));

  writeJson(path.join(process.env.APPDATA,"island-dev","data-root.json"),{id,root:relocated.rootPath});
  assert.equal(deviceDev().rootPath,relocated.rootPath);
  const standard=preferencesFile();
  const isolated=path.join(temp,"isolated");
  process.env.ISLAND_LAUNCHER_HOME=isolated;
  assert.equal(deviceDev(),null);
  assert.equal(saveConfig({dataHome:home,islandRepo:repo}).dataHome,isolated);
  assert.equal(readJson(standard).dataHome,home);
  delete process.env.ISLAND_LAUNCHER_HOME;
  fs.renameSync(home,old);
  assert.equal(loadConfig().configured,false);
  assert(!fs.existsSync(home),"离线时不能创建同名空目录");
  console.log("换机回归通过 · 首次配置、独立构建版、中文路径、配置隔离、接口与旧页面保护、同 ID 定位、离线保护");
} finally {
  setDataHome(null);
  for (const [key,value] of before) {
    if(value===undefined) delete process.env[key]; else process.env[key]=value;
  }
  const actual=fs.realpathSync.native(temp);
  if (actual===temp && path.dirname(actual)===parent && path.basename(actual).startsWith("island-locations-"))
    fs.rmSync(actual,{recursive:true,force:true});
}
