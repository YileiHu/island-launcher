import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { npmReady,validRepo } from "./locations.mjs";
import { sourceInfo } from "./builds.mjs";
import { isPortBusy, builtLaunchInfo,electronExe } from "./runner.mjs";
import { detectSchema, inspectWorkspace, loadWorkspaces } from "./workspaces.mjs";

let probeCache = { at: 0, ok: false, detail: "" };
export function invalidateProbe() {
  probeCache.at = 0;
}

function probeSqlite(repo) {
  if (repo===probeCache.repo && Date.now() - probeCache.at < 30_000) return probeCache;
  const exe = electronExe(repo);
  if (!fs.existsSync(exe)) {
    probeCache = { repo,at: Date.now(), ok: false, detail: "未找到 Electron 可执行文件" };
    return probeCache;
  }
  const result = spawnSync(exe, ["-e", "const DB=require('better-sqlite3');const db=new DB(':memory:');db.prepare('SELECT 1').get();db.close();process.stdout.write('ok')"], {
    cwd: repo,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true,
  });
  const ok = result.status === 0 && (result.stdout || "").includes("ok");
  const detail = ok ? "Electron ABI 下可加载" : (result.stderr || result.error?.message || "加载失败").trim().split(/\r?\n/).slice(0, 3).join(" ");
  probeCache = { repo,at: Date.now(), ok, detail };
  return probeCache;
}

let cached;
export function project(repo,force=false) {
  if (force || cached?.info.repo!==repo || Date.now()-cached.at>15000) cached={at:Date.now(),info:sourceInfo(repo)};
  return cached.info;
}
export async function runPreflight(cfg, workspaceId, devRunning = false) {
  const repo = cfg.islandRepo;
  const items = [];
  const add = (id, label, ok, detail, level) => items.push({ id, label, ok, detail: detail || "", level: level || (ok ? "ok" : "error") });

  const repoOk = validRepo(repo);
  add("repo","Island 源码",repoOk,repoOk ? repo : "未配置可用源码，仅支持构建版",repoOk?"ok":repo?"error":"warn");
  if (repo) {
    const npm = npmReady(cfg);
    add("npm","npm",npm,npm ? cfg.nodeDir || "系统 PATH" : "请在本机路径中指定 Node.js 目录",npm?"ok":"error");

    const modulesOk = repoOk && fs.existsSync(path.join(repo, "node_modules"));
    add("modules", "依赖已安装", modulesOk, modulesOk ? "node_modules 存在" : "缺少 node_modules，先执行 npm install");

    const exe = electronExe(repo);
    const exeOk = repoOk && fs.existsSync(exe);
    add("electron", "Electron 可执行文件", exeOk, exeOk ? "electron 存在" : "缺少 electron，先执行 npm install");

    if (repoOk && modulesOk && exeOk) {
      const probe = probeSqlite(repo);
      add("sqlite", "better-sqlite3 ABI", probe.ok, probe.detail, probe.ok ? "ok" : "error");
    } else {
      add("sqlite", "better-sqlite3 ABI", false, "依赖不完整，跳过检查", "warn");
    }

    const busy = (await Promise.all(["127.0.0.1","::1"].map(host=>isPortBusy(cfg.devPort,host)))).some(Boolean);
    if (busy && devRunning) add("port", `端口 ${cfg.devPort}`, true, "开发实例运行中", "ok");
    else add("port", `端口 ${cfg.devPort}`, !busy, busy ? `端口 ${cfg.devPort} 被占用，无法启动开发版` : "空闲");
  }

  const builtInfo = builtLaunchInfo(cfg);
  add("built", "构建版产物", builtInfo.available, builtInfo.available ? builtInfo.source : builtInfo.reason, builtInfo.available && builtInfo.known ? "ok" : "warn");

  const schema = detectSchema(repo);
  if (workspaceId) {
    const ws = loadWorkspaces(cfg).find(w => w.id === workspaceId);
    if (!ws) {
      add("workspace", "工作区", false, "工作区不存在");
    } else {
      const info = inspectWorkspace(cfg, ws, { islandSchema: schema, devRunning });
      add("root", "数据根", info.rootExists && info.manifest?.status === "ready",
        info.rootExists ? `v${info.manifest?.version ?? "?"} · ${ws.rootPath}` : `目录不存在：${ws.rootPath}`);
      add("pointer", "profile 指针", info.pointerMatches,
        info.pointerMatches ? "data-root.json 与数据根一致" : "data-root.json 缺失或不匹配");
      add("layout", "数据根结构", info.layoutOk, info.layoutOk ? "受管模块目录完整" : "缺少受管模块目录");
      if (info.manifest && schema != null) {
        add("version", "数据格式版本", info.versionOk, info.versionOk ? `与 Island 代码一致（v${schema}）` : `数据根 v${info.manifest.version}，代码 v${schema}`);
      }
    }
  }

  const blocking = ids => items.filter(item=>ids.includes(item.id) && !item.ok).map(item=>item.detail);
  const common=["repo","root","layout","version","pointer","modules","electron","sqlite"];
  const devErrors=blocking([...common,"npm","port"]);
  const builtErrors=blocking(builtInfo.kind!=="dist + electron"?["root","layout","version","pointer","built"]:[...common,"built"]);
  return { checkedAt: Date.now(), schema, git: project(repo), devRunning, items,devErrors,builtErrors };
}
