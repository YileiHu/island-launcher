import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { launcherDir, readJson, writeJson } from "./config.mjs";
import { detectSchema } from "./workspaces.mjs";

export function sourceInfo(repo) {
  if (!repo) return {repo:"",version:null,schema:null,branch:"仅构建版",dirty:null,revision:null};
  const git = args => spawnSync("git",["-C",repo,...args],{encoding:"utf8",windowsHide:true,timeout:4000});
  const status = git(["status","--porcelain=v1","-b"]);
  const [head,...changes] = (status.stdout||"").trimEnd().split(/\r?\n/);
  return {repo,version:readJson(path.join(repo,"package.json"))?.version,schema:detectSchema(repo),
    revision:git(["rev-parse","--short","HEAD"]).stdout?.trim() || null,
    branch:head.replace(/^##\s*/,"")||"未知分支",dirty:status.status===0?changes.length:null};
}

function stamp(repo,kind) {
  const files = kind==="package" ? ["release/win-unpacked/Island.exe","release/win-unpacked/resources/app.asar"]
    : ["dist/index.html","dist-electron/main.js","dist-electron/preload.js","dist-electron/searchWorker.js"];
  return files.map(file=>{
    const stat=fs.statSync(path.join(repo,file),{throwIfNoEntry:false});
    return stat ? [stat.size,stat.mtimeMs].join("-") : "missing";
  }).join("/");
}
const file = kind => path.join(launcherDir(),"build-"+kind+".json");

export function recordBuild(source,script) {
  for (const kind of script==="build"?["dist"]:["dist","package"]) {
    writeJson(file(kind),{...source,stamp:stamp(source.repo,kind),builtAt:Date.now()});
  }
}

export function buildInfo(repo,electron,explicit = "") {
  if (explicit && (!repo || path.resolve(explicit) !== path.resolve(repo,"release/win-unpacked/Island.exe"))) {
    const available = fs.statSync(explicit,{throwIfNoEntry:false})?.isFile() === true;
    return { available, command:explicit, args:[], known:false, kind:"external", record:null,
      reason:available ? "" : "指定的 Island.exe 不存在，请在本机路径中重新选择",
      source:"指定程序 · 版本未核实 · " + explicit };
  }
  const command=path.join(repo,"release/win-unpacked/Island.exe");
  const packaged=fs.existsSync(command);
  const key=packaged?"package":"dist";
  const id=stamp(repo,key);
  const record=readJson(file(key));
  const known=record?.repo===repo && record.stamp===id && record.schema!=null;
  const schema=detectSchema(repo);
  const mismatch=known && schema!=null && record.schema!==schema;
  const kind=packaged?"win-unpacked":"dist + electron";
  const missing=id.includes("missing") || (!packaged && !fs.existsSync(electron));
  const reason=missing?"构建产物不完整，请先构建或打包":mismatch?"构建数据格式 v"+record.schema+" 与源码 v"+schema+" 不一致，请重新构建":"";
  const source=known?[kind,record.version,record.revision,record.dirty?"含未提交改动":"", "v"+record.schema].filter(Boolean).join(" · "):kind+" · 构建来源未知，建议重新构建";
  return {available:!reason,reason,kind,source,known,record:known?record:null,command:packaged?command:electron,args:packaged?[]:["."]};
}
