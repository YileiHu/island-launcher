import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

export const LAUNCHER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const VERSION = JSON.parse(fs.readFileSync(path.join(LAUNCHER_ROOT, "package.json"), "utf8")).version;
export const DEFAULT_DEV_PORT = 5173;
// 场景生成的 profile 由启动器显式登记，不参与自动发现。
export const SCENARIO_IDS = ["empty", "dirty", "broken"];

// Machine preferences and shell logs must remain available when a drive is offline.
export function machineDir() {
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".config"), "IslandLauncher");
}

export function homeOverride() {
  return process.env.ISLAND_LAUNCHER_HOME?.trim() || "";
}

export function preferencesFile() {
  const override = homeOverride();
  // A sandbox home must never change the user's normal preferences.
  return override && path.isAbsolute(override)
    ? path.join(override, ".launcher", "machine.local.json")
    : path.join(machineDir(), "machine.json");
}

let activeHome;
export function setDataHome(value) { activeHome = value; }

export function dataHome() {
  const dir = activeHome || homeOverride();
  if (!dir || !path.isAbsolute(dir)) throw Error("请先配置 Launcher 数据目录");
  return path.resolve(dir);
}

export function launcherDir() { return path.join(dataHome(), ".launcher"); }
export function runsDir() { return path.join(launcherDir(), "runs"); }

export function isPathInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

// Resolve existing ancestors before creating anything under a user-selected path.
export function realLocation(file) {
  let dir = file;
  while (!fs.lstatSync(dir, { throwIfNoEntry:false }) && path.dirname(dir) !== dir) {
    dir = path.dirname(dir);
  }
  return path.join(fs.realpathSync.native(dir), path.relative(dir, file));
}

export function samePath(a, b) {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, file);
}
