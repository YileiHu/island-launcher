import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { LAUNCHER_ROOT, launcherDir, readJson, writeJson, samePath, isPathInside } from "./config.mjs";
import { detectSchema, loadWorkspaces, saveWorkspaces, ROOT_LAYOUT } from "./workspaces.mjs";
import { electronExe } from "./runner.mjs";

const journal = () => path.join(launcherDir(),"pending-swap.json");
const exists = file => !!fs.lstatSync(file,{throwIfNoEntry:false});
const pointer = profile => path.join(profile,"data-root.json");
const requireSafe = ok => { if (!ok) throw Error("场景路径、身份或快照归属不符，已停止操作"); };

function owned(cfg, ...parts) {
  let dir = cfg.dataHome;
  for (const part of parts) {
    dir = path.join(dir, part);
    requireSafe(isPathInside(cfg.dataHome, dir));
    if (exists(dir)) requireSafe(samePath(fs.realpathSync.native(dir),dir) && !fs.lstatSync(dir).isSymbolicLink());
  }
  return dir;
}

function manifest(root) {
  for (const name of [...ROOT_LAYOUT,".island/manifest.json",".island/session.lock",".island/app.db"]) {
    const file = path.join(root,name);
    const stat = fs.lstatSync(file);
    requireSafe(samePath(fs.realpathSync.native(file),file) &&
      (ROOT_LAYOUT.includes(name) ? stat.isDirectory() : stat.isFile() && stat.nlink === 1));
  }
  const m = readJson(path.join(root,".island/manifest.json"));
  requireSafe(m?.format === "island" && m.status === "ready" && m.id && Number.isInteger(m.version));
  return m;
}

function offline(cfg, root, to = "", verify = "") {
  if (!cfg.islandRepo) throw Error("场景操作需要 Island 源码和开发依赖");
  const result = spawnSync(electronExe(cfg.islandRepo), [path.join(LAUNCHER_ROOT,"src/offline.cjs"),root,to,verify], {
    cwd:cfg.islandRepo, env:{...process.env,ELECTRON_RUN_AS_NODE:"1"}, windowsHide:true, encoding:"utf8",
  });
  if (result.status !== 0) throw Error(result.stderr?.trim() || result.error?.message || "无法确认场景已离线");
}

function paths(cfg, meta) {
  return {
    root:owned(cfg,"roots",meta.dir),
    profile:owned(cfg,"profiles","island-dev-"+meta.id),
    snaps:owned(cfg,"snapshots",meta.workspaceId),
  };
}

export function checkTarget(cfg, meta, existing) {
  if (exists(journal())) throw Error("场景操作尚未恢复，请退出 Island 后重新打开启动器");
  const p = paths(cfg,meta);
  const list = loadWorkspaces(cfg);
  const ws = list.find(item => item.id === meta.workspaceId);
  for (const item of list) {
    if (item === ws) continue;
    for (const candidate of [item.rootPath,item.profileDir]) {
      const real = exists(candidate) ? fs.realpathSync.native(candidate) : candidate;
      for (const dir of Object.values(p)) requireSafe(!samePath(real,dir) && !isPathInside(real,dir) && !isPathInside(dir,real));
    }
  }
  if (!existing) {
    if (ws || exists(p.root) || exists(p.profile) || exists(p.snaps)) throw Error("同名目录或登记已存在，拒绝覆盖");
  } else {
    requireSafe(ws?.managed && ws.scenario === meta.id && samePath(ws.rootPath,p.root) && samePath(ws.profileDir,p.profile));
    const m = manifest(p.root);
    const ref = readJson(pointer(p.profile));
    requireSafe(ref?.id === m.id && ws.manifestId === m.id && samePath(ref.root,p.root));
    offline(cfg,p.root);
  }
  return {...p,ws};
}

export function staging(cfg, id = randomUUID()) {
  requireSafe(/^[a-f0-9-]{36}$/.test(id));
  const dir = owned(cfg,".launcher","transactions",id);
  return {id,dir,root:path.join(dir,"root"),profile:path.join(dir,"profile")};
}

function validateNew(cfg,meta,root,id) {
  const m = manifest(root);
  requireSafe(id === m.id && m.version === detectSchema(cfg.islandRepo));
  if (meta.id === "broken") {
    const fd = fs.openSync(path.join(root,".island/app.db"),"r");
    try {
      const marker = Buffer.alloc(22);
      fs.readSync(fd,marker);
      requireSafe(marker.toString().startsWith("ISLAND-BROKEN-DATABASE"));
    } finally { fs.closeSync(fd); }
  }
  offline(cfg,root,"",meta.id === "broken" ? "" : "healthy");
  return m;
}

function snapshotInfo(ws,id,automatic) {
  return {id,workspaceId:ws.id,workspaceName:ws.name,scenario:ws.scenario,createdAt:new Date().toISOString(),
    manifestId:ws.manifestId,formatVersion:manifest(ws.rootPath).version,automatic};
}

export function listSnapshots(cfg,wsId) {
  const dir = owned(cfg,"snapshots",wsId);
  if (!exists(dir)) return [];
  return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory() && /^[a-z0-9-]+$/i.test(e.name))
    .map(e=>readJson(owned(cfg,"snapshots",wsId,e.name,"snapshot.json")))
    .filter(s=>s?.workspaceId===wsId && typeof s.createdAt==="string")
    .sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}

export function createSnapshot(cfg,meta) {
  const p = checkTarget(cfg,meta,true);
  const id = randomUUID();
  const dir = path.join(p.snaps,id);
  fs.mkdirSync(dir,{recursive:true});
  const copy = path.join(dir,"root");
  offline(cfg,p.root,copy);
  validateNew(cfg,meta,copy,p.ws.manifestId);
  const data = snapshotInfo(p.ws,id,false);
  writeJson(path.join(dir,"snapshot.json"),data);
  return data;
}

export function restoreSnapshot(cfg,meta,id) {
  requireSafe(/^[a-z0-9-]+$/i.test(id));
  const p = checkTarget(cfg,meta,true);
  const dir = owned(cfg,"snapshots",meta.workspaceId,id);
  const info = readJson(path.join(dir,"snapshot.json"));
  requireSafe(info?.id===id && info.workspaceId===p.ws.id && info.scenario===meta.id);
  const source = owned(cfg,"snapshots",meta.workspaceId,id,"root");
  const m = manifest(source);
  requireSafe(m.id===info.manifestId && m.version===info.formatVersion);
  const temp = staging(cfg);
  fs.mkdirSync(temp.dir,{recursive:true});
  offline(cfg,source,temp.root);
  return install(cfg,meta,temp,m.id,p.ws,"restore");
}

// The registry write commits a swap. Until then the old root, profile pointer
// and registry remain recoverable, including after a power loss between renames.
export function install(cfg,meta,temp,id,previous,kind="generate") {
  const deleting = kind==="remove";
  const m = deleting ? null : validateNew(cfg,meta,temp.root,id);
  const p = checkTarget(cfg,meta,!!previous);
  requireSafe(p.ws?.manifestId===previous?.manifestId);
  const list = loadWorkspaces(cfg).filter(w=>w.id!==meta.workspaceId);
  const dest = deleting ? temp.dir : path.join(p.snaps,temp.id);
  const now = new Date().toISOString();
  const next = !deleting && {...previous,id:meta.workspaceId,managed:true,scenario:meta.id,
    name:previous?.name || meta.name,description:meta.description,createdAt:previous?.createdAt || now,
    rootPath:p.root,profileDir:p.profile,bindingHome:cfg.dataHome,manifestId:m.id,formatVersion:m.version,batch:temp.id,
    [kind==="restore"?"restoredAt":"generatedAt"]:now};
  const backup = previous && !deleting ? snapshotInfo(previous,temp.id,true) : null;
  if (previous) fs.mkdirSync(dest,{recursive:true});
  fs.mkdirSync(path.dirname(p.root),{recursive:true});
  writeJson(journal(),{scenario:meta.id,tx:temp.id,previous:previous?.manifestId || null,id,deleting});
  try {
    if (previous) {
      fs.renameSync(p.root,path.join(dest,"root"));
      offline(cfg,path.join(dest,"root"));
    }
    if (deleting) {
      fs.renameSync(p.profile,path.join(dest,"profile"));
      if (exists(p.snaps)) fs.renameSync(p.snaps,path.join(dest,"snapshots"));
      writeJson(path.join(dest,"removed.json"),previous);
    } else {
      fs.renameSync(temp.root,p.root);
      writeJson(pointer(p.profile),{root:p.root,id:m.id});
      if (backup) writeJson(path.join(dest,"snapshot.json"),backup);
      list.push(next);
    }
    saveWorkspaces(list);
  } catch(error) {
    recover(cfg,[meta]);
    throw error;
  }
  fs.unlinkSync(journal());
  return deleting ? {recycled:dest} : next;
}

export function recover(cfg,scenarios) {
  if (!exists(journal())) return;
  const j = readJson(journal());
  const meta = scenarios.find(s=>s.id===j?.scenario);
  requireSafe(meta);
  const p = paths(cfg,meta);
  const temp = staging(cfg,j.tx);
  const ws = loadWorkspaces(cfg).find(w=>w.id===meta.workspaceId);
  if (!(j.deleting ? !ws : ws?.batch===j.tx)) {
    requireSafe((ws?.manifestId || null)===j.previous);
    const dir = j.deleting ? temp.dir : owned(cfg,"snapshots",meta.workspaceId,j.tx);
    const saved = path.join(dir,"root");
    if (!j.deleting && !exists(temp.root) && exists(p.root)) {
      requireSafe(manifest(p.root).id===j.id);
      offline(cfg,p.root);
      fs.renameSync(p.root,temp.root);
    }
    if (j.deleting) {
      for (const [from,to] of [["profile",p.profile],["snapshots",p.snaps]]) {
        const file=path.join(dir,from);
        if (exists(file)) fs.renameSync(file,to);
      }
    }
    if (j.previous) {
      if (exists(saved)) {
        requireSafe(manifest(saved).id===j.previous);
        fs.mkdirSync(path.dirname(p.root),{recursive:true});
        fs.renameSync(saved,p.root);
      }
      requireSafe(manifest(p.root).id===j.previous);
      writeJson(pointer(p.profile),{root:p.root,id:j.previous});
      const metaFile = path.join(dir,"snapshot.json");
      if (!j.deleting && exists(metaFile)) fs.unlinkSync(metaFile);
    } else if (exists(p.profile)) {
      requireSafe(!exists(pointer(p.profile)) || readJson(pointer(p.profile))?.id===j.id);
      fs.renameSync(p.profile,path.join(temp.dir,"uncommitted-profile"));
    }
  }
  fs.unlinkSync(journal());
}
