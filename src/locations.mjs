import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_DEV_PORT, LAUNCHER_ROOT, homeOverride, isPathInside, machineDir,
  preferencesFile, readJson, realLocation, samePath, setDataHome, writeJson,
} from "./config.mjs";

const isFile = file => fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
const isDir = dir => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;
const appData = () => process.env.APPDATA || "";

export function deviceDev() {
  if (!appData() || homeOverride()) return null;
  try {
    const profileDir = fs.realpathSync.native(path.join(appData(), "island-dev"));
    const ref = readJson(path.join(profileDir, "data-root.json"));
    return { profileDir, rootPath: typeof ref?.root === "string" ? ref.root : "" };
  } catch { return null; }
}

function suggestedHome() {
  const profile = deviceDev()?.profileDir;
  if (profile && path.basename(path.dirname(profile)) === "profiles") {
    const parent = path.dirname(path.dirname(profile));
    if (isFile(path.join(parent, ".launcher", "workspaces.json"))) return parent;
  }
  return path.join(machineDir(), "IslandDev");
}

export function validRepo(repo) {
  if (!repo || !path.isAbsolute(repo)) return false;
  const pkg = readJson(path.join(repo, "package.json"));
  return pkg?.name === "island" && !!pkg.scripts?.["electron:dev"] &&
    isFile(path.join(repo, "electron", "main.ts")) && isFile(path.join(repo, "electron", "database.ts"));
}

function suggestedRepo(home) {
  const previous = readJson(path.join(home, ".launcher", "config.json"))?.islandRepo;
  if (typeof previous === "string" && path.isAbsolute(previous)) return previous;
  const sibling = path.resolve(LAUNCHER_ROOT, "..", "island");
  return validRepo(sibling) ? sibling : "";
}

function absolute(value, label) {
  const raw = String(value || "").trim().replace(/^"(.*)"$/, "$1");
  if (!path.isAbsolute(raw) || (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(raw))) {
    throw Error(label + "需要本机绝对路径");
  }
  return path.resolve(raw);
}

function checkHome(dir, repo, create) {
  if (samePath(dir, path.parse(dir).root)) throw Error("请使用独立文件夹，不能选择整个磁盘");
  for (const base of [repo, LAUNCHER_ROOT].filter(Boolean)) {
    if (samePath(dir, base) || isPathInside(base, dir) || isPathInside(dir, base))
      throw Error("数据目录与代码、安装目录不能相同或互相包含");
  }
  if (!fs.existsSync(dir) && !create) throw Error("原数据目录不在线，请检查磁盘或重新选择目录");
  if (!samePath(realLocation(dir), dir)) throw Error("请直接选择数据目录的真实位置");
  if (fs.existsSync(dir)) {
    if (!isDir(dir)) throw Error("请选择有效的数据文件夹");
    if ([".island", "data-root.json", ".git"].some(name => fs.existsSync(path.join(dir, name))))
      throw Error("请选择存放 profiles 和 roots 的 Launcher 目录，不能直接使用 Island 数据根、profile 或 Git 目录");
    const entries = fs.readdirSync(dir);
    if (entries.length && !entries.some(name => [".launcher", "profiles", "roots"].includes(name)))
      throw Error("请选择空目录或已有 Launcher 数据目录");
  }
  for (const part of [".launcher","roots","profiles","snapshots"]) {
    const file = path.join(dir, part);
    if (fs.existsSync(file) && (!isDir(file) || !samePath(fs.realpathSync.native(file), file)))
      throw Error(part + " 必须是数据目录中的真实文件夹");
  }
  const registry = path.join(dir, ".launcher", "workspaces.json");
  if (fs.existsSync(registry)) {
    const rows = readJson(registry);
    if (!Array.isArray(rows) || !rows.every(w => w && typeof w.id==="string" &&
      typeof w.profileDir==="string" && typeof w.rootPath==="string" &&
      path.isAbsolute(w.profileDir) && path.isAbsolute(w.rootPath))) throw Error("工作区登记表损坏，请检查备份");
  }
}

export function validateLocations(input, { create = false } = {}) {
  const dataHome = absolute(homeOverride() || input.dataHome, "数据目录");
  const islandRepo = input.islandRepo ? absolute(input.islandRepo, "Island 源码目录") : "";
  const builtExe = input.builtExe ? absolute(input.builtExe, "构建版程序") : "";
  const nodeDir = input.nodeDir ? absolute(input.nodeDir, "Node.js 目录") : "";
  if (!islandRepo && !builtExe) throw Error("请指定 Island 源码目录，或选择独立的 Island.exe");
  if (islandRepo && !validRepo(islandRepo)) throw Error("请选择含 electron:dev 脚本和 electron/main.ts 的 Island 仓库根目录");
  if (builtExe && (path.basename(builtExe).toLowerCase() !== "island.exe" || !isFile(builtExe)))
    throw Error("请选择已安装或解包的 Island.exe，不能选择安装程序");
  if (nodeDir && !(isFile(path.join(nodeDir, "node.exe")) && isFile(path.join(nodeDir, "npm.cmd"))))
    throw Error("指定的 Node.js 目录需同时包含 node.exe 和 npm.cmd");
  checkHome(dataHome, islandRepo, create);
  return { dataHome, islandRepo, builtExe, nodeDir };
}

function port() {
  const value = Number(process.env.ISLAND_LAUNCHER_PORT || 5199);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw Error("ISLAND_LAUNCHER_PORT 无效");
  return value;
}

function runtime(values, problem = "") {
  return {
    ...values, problem, configured: !problem, devPort: DEFAULT_DEV_PORT, launcherPort: port(),
    homeLocked: !!homeOverride(), preferencesFile: preferencesFile(),
  };
}

export function loadConfig() {
  const file = preferencesFile();
  const raw = readJson(file);
  const saved = typeof raw?.dataHome === "string" && path.isAbsolute(raw.dataHome) &&
    ["islandRepo","builtExe","nodeDir"].every(k=>raw[k] == null || typeof raw[k] === "string") ? raw : null;
  const home = homeOverride() || saved?.dataHome || suggestedHome();
  const values = {
    dataHome: home, islandRepo: saved?.islandRepo ?? suggestedRepo(home),
    nodeDir: saved?.nodeDir || "", builtExe: saved?.builtExe || "",
  };
  if (!saved) return runtime(values, fs.existsSync(file) ? "本机配置无法读取，请确认路径后重新保存" : "请先确认这台电脑上的路径");
  try {
    const checked = validateLocations(values);
    fs.accessSync(checked.dataHome, fs.constants.R_OK | fs.constants.W_OK);
    setDataHome(checked.dataHome);
    return runtime(checked);
  } catch (error) { return runtime(values, error.message); }
}

export function saveConfig(input) {
  const values = validateLocations(input, { create: true });
  fs.mkdirSync(path.join(values.dataHome, ".launcher", "runs"), { recursive: true });
  checkHome(values.dataHome, values.islandRepo, false);
  fs.accessSync(path.join(values.dataHome, ".launcher"), fs.constants.R_OK | fs.constants.W_OK);
  writeJson(preferencesFile(), values);
  setDataHome(values.dataHome);
  return runtime(values);
}

// Keep PATH changes local to npm children. Never interpolate a user path into a shell command.
export function npmEnv(cfg) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ISLAND_USER_DATA;
  if (cfg.nodeDir) {
    const key = Object.keys(env).find(k => k.toLowerCase() === "path") || "PATH";
    env[key] = cfg.nodeDir + path.delimiter + (env[key] || "");
  }
  return env;
}

export function npmReady(cfg) {
  const env = npmEnv(cfg);
  const key = Object.keys(env).find(k => k.toLowerCase() === "path");
  const name = process.platform === "win32" ? "npm.cmd" : "npm";
  return (env[key] || "").split(path.delimiter).some(dir => dir && isFile(path.join(dir, name)));
}
