import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { LAUNCHER_ROOT, realLocation, launcherDir, readJson, writeJson, isPathInside, samePath, SCENARIO_IDS } from "./config.mjs";

export const ROOT_LAYOUT = [".island", "Notes", "Diary", "Whiteboards", "PDFs", "Growth/attachments/works", "Growth/attachments/seasons"];

function registryFile() {
  return path.join(launcherDir(), "workspaces.json");
}

function manifestOf(rootPath) {
  return readJson(path.join(rootPath, ".island", "manifest.json"));
}

export function detectSchema(repo) {
  if (!repo) return null;
  const file = path.join(repo, "electron", "database.ts");
  try {
    const text = fs.readFileSync(file, "utf8");
    const m = text.match(/ROOT_SCHEMA\s*=\s*(\d+)/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

const ignoredFile = () => path.join(launcherDir(), "removed-profiles.json");
function discover(cfg, list) {
  const ignored = readJson(ignoredFile()) || [];
  const profiles = path.join(cfg.dataHome, "profiles");
  let entries = [];
  try {
    entries = fs.readdirSync(profiles, { withFileTypes: true });
  } catch {
    return list;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const m = entry.name.match(/^island-dev-(.+)$/);
    if (!m) continue;
    if (SCENARIO_IDS.includes(m[1])) continue;
    const profileDir = path.join(profiles, entry.name);
    if (ignored.some(p => samePath(p, profileDir)) || list.some(ws => samePath(ws.profileDir, profileDir) || ws.id === m[1] || path.basename(ws.profileDir).toLowerCase()===entry.name.toLowerCase())) continue;
    if (SCENARIO_IDS.includes(m[1].replace(/^scenario-/, ""))) continue;
    const pointer = readJson(path.join(profileDir, "data-root.json"));
    const fallbackRoot = path.join(cfg.dataHome, "roots", `IslandData-Dev-${m[1]}`);
    const rootPath = typeof pointer?.root === "string" && path.isAbsolute(pointer.root) ? pointer.root : fallbackRoot;
    list.push({
      id: entry.name.slice("island-dev-".length),
      name: entry.name.slice("island-dev-".length),
      profileDir,
      rootPath,
      description: "自动发现",
      createdAt: null,
    });
  }
  return list;
}

export function loadWorkspaces(cfg, { seed = true } = {}) {
  const file = registryFile();
  let list = readJson(file);
  if (!Array.isArray(list)) {
    if (fs.existsSync(file)) throw Error("工作区登记表损坏，已停止自动发现");
    list = [];
    if (seed) {
      const defaultProfile = path.join(cfg.dataHome, "profiles", "island-dev");
      const pointer = readJson(path.join(defaultProfile, "data-root.json"));
      const defaultRoot = typeof pointer?.root === "string" && path.isAbsolute(pointer.root) ? pointer.root : path.join(cfg.dataHome, "roots", "IslandData-Dev");
      if (fs.existsSync(defaultProfile) || fs.existsSync(defaultRoot)) {
        list.push({
          id: "island-dev",
          name: "默认开发",
          profileDir: defaultProfile,
          rootPath: defaultRoot,
          description: "默认开发环境",
          createdAt: null,
        });
      }
      list = discover(cfg, list);
      writeJson(file, list);
    }
    return list;
  }
  const before = list.length;
  list = discover(cfg, list);
  if (list.length !== before) writeJson(file, list);
  return list;
}

export function saveWorkspaces(list) {
  writeJson(registryFile(), list);
}

export function getWorkspace(cfg, id) {
  return loadWorkspaces(cfg).find(ws => ws.id === id) || null;
}

export function inspectWorkspace(cfg, ws, { islandSchema = detectSchema(cfg.islandRepo), devRunning = false } = {}) {
  const profileExists = fs.existsSync(ws.profileDir);
  const rootExists = fs.existsSync(ws.rootPath);
  const manifest = rootExists ? manifestOf(ws.rootPath) : null;
  const pointer = readJson(path.join(ws.profileDir, "data-root.json"));
  const pointerMatches = !!pointer && !!manifest && pointer.id === manifest.id && typeof pointer.root === "string" && path.isAbsolute(pointer.root) && samePath(pointer.root, ws.rootPath);
  const layoutOk = rootExists && ROOT_LAYOUT.every(dir => fs.existsSync(path.join(ws.rootPath, dir)));
  const manifestOk = !!manifest && manifest.format === "island" && manifest.status === "ready" && typeof manifest.id === "string";
  const versionOk = manifestOk && (islandSchema == null || manifest.version === islandSchema);
  const issues = [];
  const relocation = suggestRelocation(cfg,ws);
  if (relocation.changed) issues.push({level:"error",message:"数据目录已变化，请重新定位此工作区"});
  if (ws.manifestId && manifest && ws.manifestId!==manifest.id) issues.push({level:"error",message:"数据集 ID 与登记不符"});
  if (!profileExists) issues.push({ level: "error", message: "profile 目录不存在" });
  if (!rootExists) issues.push({ level: "error", message: "数据根目录不存在" });
  if (rootExists && !manifestOk) issues.push({ level: "error", message: "数据根缺少有效的 .island/manifest.json" });
  if (manifestOk && !versionOk) issues.push({ level: "error", message: `数据格式 v${manifest.version} 与当前 Island 代码 v${islandSchema} 不一致` });
  if (rootExists && manifestOk && !layoutOk) issues.push({ level: "error", message: "数据根目录结构不完整（缺少受管模块目录）" });
  if (profileExists && rootExists && manifestOk && !pointerMatches) issues.push({ level: "error", message: "profile 的 data-root.json 指针与数据根不匹配" });
  return {
    ...ws,
    relocation,
    profileExists,
    rootExists,
    manifest,
    pointerMatches,
    layoutOk,
    versionOk,
    running: devRunning,
    issues,
  };
}

export function addWorkspace(cfg, input) {
  const name = String(input.name || "").trim();
  const rootInput = String(input.rootPath || "").trim();
  if (!name) throw new Error("请填写工作区名称");
  if (!rootInput || !path.isAbsolute(rootInput)) throw new Error("数据根路径必须是绝对路径");
  const rootPath = path.resolve(rootInput);
  if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) throw new Error("数据根目录不存在");
  const manifest = manifestOf(rootPath);
  if (!manifest || manifest.format !== "island" || manifest.status !== "ready" || typeof manifest.id !== "string") {
    throw new Error("该目录不是有效的 Island 数据根（缺少 ready 状态的 .island/manifest.json）");
  }

  const list = loadWorkspaces(cfg);
  const base = slugify(input.id || input.slug || name) || `ws-${Date.now().toString(36)}`;
  let id = base;
  for (let n = 2; list.some(ws => ws.id === id); n++) id = `${base}-${n}`;

  if (SCENARIO_IDS.some(key => id === "scenario-" + key || id === key)) throw Error("该名称已保留给测试场景");
  const profileInput = String(input.profileDir || "").trim();
  if (profileInput && !path.isAbsolute(profileInput)) throw Error("profile 需要绝对路径");
  const profileDir = profileInput ? path.resolve(profileInput) : path.join(cfg.dataHome, "profiles", `island-dev-${id}`);
  checkBinding(cfg, list, rootPath, profileDir);
  return registerWorkspace(cfg, list, {id,name,rootPath,profileDir,manifest,input});
}

function checkBinding(cfg, list, rootPath, profileDir, managed = false) {
  if (fs.existsSync(profileDir) && !fs.statSync(profileDir).isDirectory()) throw Error("profile 必须是文件夹");
  const root=realLocation(rootPath), profile=realLocation(profileDir);
  if (!samePath(root,rootPath) || !samePath(profile,profileDir)) throw Error("请选择真实路径，不要选择目录联接或软链接");
  const overlaps = (a,b) => samePath(a,b)||isPathInside(a,b)||isPathInside(b,a);
  const forbidden = [LAUNCHER_ROOT,launcherDir(),path.join(cfg.dataHome,"snapshots"),cfg.islandRepo].filter(Boolean);
  for (const item of list) forbidden.push(item.rootPath,item.profileDir);
  if (forbidden.some(p=>overlaps(root,p)||overlaps(profile,p))) throw Error("路径与仓库、备份或已有工作区重叠");
  if (overlaps(root,profile)) throw Error("profile 不能和数据根相同或互相包含");
  if (managed) return;
  for (const key of SCENARIO_IDS) {
    const reserved = [path.join(cfg.dataHome,"roots","IslandData-Dev-"+key), path.join(cfg.dataHome,"profiles","island-dev-"+key)];
    for (const target of [profileDir,rootPath]) {
      const real = fs.existsSync(target) ? fs.realpathSync.native(target) : target;
      if (reserved.some(dir => samePath(dir,real) || isPathInside(dir,real) || isPathInside(real,dir))) throw Error("不可绑定测试场景专用目录");
    }
  }
}

function registerWorkspace(cfg, list, {id,name,rootPath,profileDir,manifest,input}) {
  fs.mkdirSync(profileDir, { recursive: true });
  const pointerFile = path.join(profileDir, "data-root.json");
  const existing = readJson(pointerFile);
  if (!existing && fs.existsSync(pointerFile)) throw Error("已有指针损坏，拒绝覆盖");
  if (existing) {
    if (existing.id !== manifest.id || !existing.root || !samePath(existing.root, rootPath)) {
      throw new Error("该 profile 已绑定其他数据根，请换一个 profile 目录");
    }
  } else {
    writeJson(pointerFile, { root: rootPath, id: manifest.id });
  }

  const ws = {
    id,
    name,
    profileDir,
    rootPath,
    manifestId:manifest.id,
    bindingHome:cfg.dataHome,
    description: String(input.description || "").trim(),
    createdAt: new Date().toISOString(),
  };
  list.push(ws);
  saveWorkspaces(list);
  return ws;
}

export function removeWorkspace(cfg, id) {
  const list = loadWorkspaces(cfg);
  const next = list.filter(ws => ws.id !== id);
  if (next.length === list.length) throw new Error("工作区不存在");
  const ws = list.find(w => w.id === id);
  if (ws.managed) throw Error("请通过场景管理移除受管工作区");
  writeJson(ignoredFile(), [...new Set([...(readJson(ignoredFile()) || []),ws.profileDir])]);
  saveWorkspaces(next);
  return next;
}

// Older registries used absolute paths only. Suggest a rebase only for the
// conventional profiles/<id> tree. External roots always require explicit selection.
export function suggestRelocation(cfg, ws) {
  const dir = path.dirname(ws.profileDir);
  const old = ws.bindingHome || (path.basename(dir).toLowerCase()==="profiles" ? path.dirname(dir) : "");
  const moved = old && !samePath(old,cfg.dataHome);
  const suggest = file => moved && isPathInside(old,file)
    ? path.join(cfg.dataHome,path.relative(old,file)) : file;
  const profileDir=suggest(ws.profileDir);
  const rootPath=suggest(ws.rootPath);
  return {profileDir,rootPath,changed:!samePath(profileDir,ws.profileDir) || !samePath(rootPath,ws.rootPath)};
}

export function relocateWorkspace(cfg, id, input, meta) {
  const list=loadWorkspaces(cfg);
  const ws=list.find(item=>item.id===id);
  if (!ws) throw Error("工作区不存在");
  if (![input.rootPath,input.profileDir].every(file=>typeof file==="string" && path.isAbsolute(file)))
    throw Error("请指定数据根和 profile 的绝对路径");
  const rootPath=path.resolve(input.rootPath);
  const profileDir=path.resolve(input.profileDir);
  if (ws.managed && (!meta || meta.workspaceId!==ws.id || ws.scenario!==meta.id ||
      !samePath(rootPath,path.join(cfg.dataHome,"roots",meta.dir)) ||
      !samePath(profileDir,path.join(cfg.dataHome,"profiles","island-dev-"+meta.id)))) {
    throw Error("受管场景只能定位到该场景的专用目录");
  }
  checkBinding(cfg,list.filter(w=>w!==ws),rootPath,profileDir,ws.managed);
  const manifest=manifestOf(rootPath);
  const file=path.join(profileDir,"data-root.json");
  const original=readJson(file);
  const old=readJson(path.join(ws.profileDir,"data-root.json"));
  // A pre-0.4 registry has no ID. Its copied pointer must still identify the registered root.
  const previousId=pointer=>typeof pointer?.root==="string" && path.isAbsolute(pointer.root) &&
    samePath(pointer.root,ws.rootPath) ? pointer.id : null;
  const expected=ws.manifestId || previousId(old) || previousId(original);
  if (!expected || manifest?.id!==expected || manifest.format!=="island" || manifest.status!=="ready" ||
      !ROOT_LAYOUT.every(name=>fs.statSync(path.join(rootPath,name),{throwIfNoEntry:false})?.isDirectory()) ||
      !fs.statSync(path.join(rootPath,".island/app.db"),{throwIfNoEntry:false})?.isFile())
    throw Error("请选择同 ID 的完整数据根，原登记保持不变");
  if (ws.managed && !original) throw Error("请将受管场景的 profile 一并复制到新位置");
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if (stat && (!stat.isFile() || stat.nlink!==1 || original?.id!==expected))
    throw Error("所选 profile 的指针损坏或绑定了其他数据集");
  if (["-wal","-journal"].some(s=>fs.statSync(path.join(rootPath,".island","app.db"+s),{throwIfNoEntry:false})?.size))
    throw Error("数据根有未结写入，请从原位置正常退出后再复制");
  if (!stat && fs.existsSync(profileDir) && fs.readdirSync(profileDir).length)
    throw Error("新 profile 请选择空目录");
  const backup=path.join(launcherDir(),"binding-backups",randomUUID()+".json");
  writeJson(backup,{workspace:ws,profileDir,original,createdAt:new Date().toISOString()});
  const next={...ws,rootPath,profileDir,manifestId:expected,bindingHome:cfg.dataHome};
  writeJson(file,{root:rootPath,id:expected});
  try { saveWorkspaces(list.map(item=>item===ws?next:item)); }
  catch (error) {
    if (original) writeJson(file,original);
    else fs.unlinkSync(file);
    throw error;
  }
  return {workspace:next,backup};
}
