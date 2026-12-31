import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { npmEnv, npmReady } from "./locations.mjs";
import { buildInfo, recordBuild, sourceInfo } from "./builds.mjs";
import net from "node:net";
import path from "node:path";
import { runsDir, readJson } from "./config.mjs";

export const ACTION_PRESETS = [
  { script: "verify", group: "check", label: "检查 verify", desc: "lint + docs:check" },
  { script: "lint", group: "check", label: "类型检查", desc: "tsc --noEmit" },
  { script: "docs", group: "check", label: "生成参考文档", desc: "重新生成 docs/reference/*" },
  { script: "docs:check", group: "check", label: "文档检查", desc: "契约 / 链接 / 复用 / 样式检查" },
  { script: "build", group: "build", label: "生产构建", desc: "tsc + vite build" },
  { script: "electron:build", group: "build", label: "打包安装包", desc: "vite build + electron-builder（NSIS）" },
  { script: "release:win", group: "build", label: "发版构建", desc: "verify + 打包安装包" },
  { script: "rebuild", group: "build", label: "重编译 better-sqlite3", desc: "为 Electron 重编译原生模块" },
];

const GROUP_LABELS = { check: "检查", build: "构建", other: "其他脚本" };
const HIDDEN_SCRIPTS = new Set(["dev", "preview", "electron:dev"]);

export function listActions(repo) {
  if (!repo) return [];
  const pkg = readJson(path.join(repo, "package.json"));
  const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? Object.keys(pkg.scripts) : [];
  const known = new Set(scripts);
  const groups = new Map();
  const push = (group, action) => {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(action);
  };
  for (const preset of ACTION_PRESETS) {
    if (known.has(preset.script)) push(preset.group, { ...preset, script: preset.script });
  }
  for (const script of scripts) {
    if (HIDDEN_SCRIPTS.has(script) || ACTION_PRESETS.some(p => p.script === script)) continue;
    push("other", { script, group: "other", label: script, desc: String(pkg.scripts[script] || "").slice(0, 80) });
  }
  return [...groups.entries()].map(([id, actions]) => ({ id, label: GROUP_LABELS[id] || id, actions }));
}

export function isPortBusy(port, host = "127.0.0.1") {
  return new Promise(resolve => {
    const socket = net.connect({ port, host });
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(500);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
    }
  }
}

export function electronExe(repo) {
  return process.platform === "win32"
    ? path.join(repo, "node_modules", "electron", "dist", "electron.exe")
    : path.join(repo, "node_modules", ".bin", "electron");
}

export function builtLaunchInfo(cfg) {
  return buildInfo(cfg.islandRepo,electronExe(cfg.islandRepo),cfg.builtExe);
}

const runs = new Map();
let activeTask = null;
let activeDev = null;
const built = new Map();

function runId() {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function summary(run) {
  return {
    id: run.id,
    kind: run.kind,
    script: run.script,
    label: run.label,
    workspaceId: run.workspaceId || null,
    workspaceName: run.workspaceName || null,
    status: run.status,
    exitCode: run.exitCode,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    durationMs: run.endedAt ? run.endedAt - run.startedAt : Date.now() - run.startedAt,
    logFile: run.logFile,
    source: run.source, batch:run.batch, buildPath:run.buildPath,
    diagnostic: startupFailure(run),
  };
}

function spawnCommand({ ws, source, command, args = [], cwd, env, kind, label, script, workspaceId, workspaceName, shell = false, onClose }) {
  const id = runId();
  const logFile = path.join(runsDir(), `${id}.log`);
  const stream = fs.createWriteStream(logFile, { flags: "a" });
  stream.on("error", error => {
    console.error("[launcher] 日志写入失败", error.message);
    run.stream=null;
    run.flushing=false;
  });
  const run = {
    id, kind, script: script || kind, label, workspaceId, workspaceName,
    profile:ws?.profileDir,source,buildPath:kind==="built" && !source ? command : undefined,batch:ws?.batch || ws?.manifestId,
    pid: null, startedAt: Date.now(), endedAt: null, exitCode: null,
    status: "running", stopRequested: false, logFile, stream,
  };
  runs.set(id, run);

  let child;
  try {
    child = spawn(command, args, {
      cwd, env, shell, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
  } catch (error) {
    run.status = "failed";
    run.endedAt = Date.now();
    stream.end(`无法启动：${error.message}\n`);
    run.stream = null;
    throw error;
  }
  run.pid = child.pid;
  child.once("exit",()=>{run.pid=null;});
  const append = text => {
    if (!run.stream) return;
    run.stream.write(text);
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  child.on("error", error => {
    append(`\n[启动器] 进程错误：${error.message}\n`);
  });
  child.on("close", (code, signal) => {
    run.exitCode = code;
    run.endedAt = Date.now();
    run.status = run.stopRequested ? "stopped" : code === 0 ? "done" : "failed";
    try { onClose?.(run); } catch(error) {
      run.status="failed";
      append("\n[启动器] "+error.message+"\n");
    }
    run.diagnostic=startupFailure(run);
    run.profile=null;
    append(`\n[启动器] 进程结束：exit=${code}${signal ? ` signal=${signal}` : ""}，用时 ${((run.endedAt - run.startedAt) / 1000).toFixed(1)}s\n`);
    if (run.stream) {
      run.flushing=true;
      run.stream.end(()=>{run.flushing=false;});
      run.stream=null;
    }
    if (activeTask === run) activeTask = null;
    if (activeDev?.run === run) activeDev = null;
    for (const [wsId, entry] of built) if (entry.run === run) built.delete(wsId);
    try {
      fs.writeFileSync(path.join(runsDir(), `${run.id}.json`), JSON.stringify(summary(run), null, 2));
    } catch { /* best effort */ }

  });
  return run;
}

function startupFailure(run) {
  if (!run.profile) return run.diagnostic;
  const file=path.join(run.profile,"startup.log");
  try {
    const stat=fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink!==1 || stat.mtimeMs<run.startedAt || stat.size>2*1024*1024) return;
    if (run.lastRead===stat.mtimeMs) return run.diagnostic;
    const lines=fs.readFileSync(file,"utf8").trimEnd().split(/\r?\n/);
    const last=JSON.parse(lines.at(-1));
    if (Date.parse(last.time)>=run.startedAt) {
      run.lastRead=stat.mtimeMs;
      run.diagnostic=last;
    }
  } catch { /* No diagnostic yet */ }
  return run.diagnostic;
}

let history;
export function resetRunHistory() {
  if (activeTask || activeDev || built.size) throw Error("请先停止运行中的实例和任务");
  history = undefined;
  runs.clear();
}
export function listRuns(limit = Infinity) {
  const merged = new Map(history);
  if (!history) try {
    for (const name of fs.readdirSync(runsDir())) {
      if (!name.endsWith(".json")) continue;
      const meta = readJson(path.join(runsDir(), name));
      if (meta?.id) merged.set(meta.id, meta);
    }
    history=merged;
  } catch { /* no history yet */ }
  for (const run of runs.values()) merged.set(run.id, summary(run));
  return [...merged.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
}

export function getRun(id) {
  return runs.get(id) || null;
}

export function readRunLog(id, offset = 0) {
  if (!/^r-[a-z0-9-]+$/i.test(id)) return null;
  const run = runs.get(id);
  const meta = run ? summary(run) : readJson(path.join(runsDir(), `${id}.json`));
  if (!meta) return null;
  const file = path.join(runsDir(),id+".log");
  const start=Number.isSafeInteger(offset) && offset>=0?offset:0;
  let size=0, log="",nextOffset=start;
  const streaming=meta.status==="running" || !!run?.flushing;
  if (fs.existsSync(file)) {
    const fd=fs.openSync(file,"r");
    try {
      size=fs.fstatSync(fd).size;
      const buffer=Buffer.alloc(Math.min(512*1024,Math.max(0,size-start)));
      const n=fs.readSync(fd,buffer,0,buffer.length,start);
      const decoder=new StringDecoder("utf8");
      log=decoder.write(buffer.subarray(0,n));
      if (!streaming && start+n===size) log+=decoder.end();
      nextOffset=start+n-(decoder.lastNeed ? decoder.lastTotal-decoder.lastNeed : 0);
    } finally { fs.closeSync(fd); }
  }
  return {...meta,log,nextOffset,more:streaming || nextOffset<size};
}

export function startAction(cfg, script) {
  if (!npmReady(cfg)) throw Error("请在本机路径中指定 Node.js 目录");
  const pkg = readJson(path.join(cfg.islandRepo, "package.json"));
  if (!/^[a-zA-Z0-9_:-]+$/.test(script) || !Object.hasOwn(pkg?.scripts||{},script)) throw new Error(`Island 的 package.json 中没有脚本：${script}`);
  if (script === "electron:dev" || script === "dev") throw new Error("开发启动请使用「启动开发」按钮");
  if (activeTask && activeTask.status === "running") {
    throw new Error(`已有任务在运行：${activeTask.label}，请等待结束或先停止`);
  }
  const env = npmEnv(cfg);
  const source=["build","electron:build","release:win"].includes(script)?sourceInfo(cfg.islandRepo):null;
  const preset = ACTION_PRESETS.find(p => p.script === script);
  const run = spawnCommand({
    command: "npm", args: ["run", script], shell: true,
    cwd: cfg.islandRepo, env, kind: "action", script,
    label: preset?.label || script, source,
    onClose:run=>{ if (source && run.status==="done") recordBuild(source,script); },
  });
  activeTask = run;
  return summary(run);
}

export function startScenarioTask(cfg, { command, args, env, label, script, workspaceId, workspaceName, onClose }) {
  if (activeTask && activeTask.status === "running") {
    throw new Error(`已有任务在运行：${activeTask.label}，请等待结束或先停止`);
  }
  const run = spawnCommand({
    command, args, cwd: cfg.islandRepo, env, kind: "scenario", script, label,
    workspaceId, workspaceName, onClose,
  });
  activeTask = run;
  return summary(run);
}

export function stopRun(id) {
  const run = runs.get(id);
  if (!run || !run.pid || run.status !== "running") return false;
  run.stopRequested = true;
  killTree(run.pid);
  return true;
}

export function startDev(cfg, ws, source) {
  if (activeDev) throw new Error(`开发实例已在运行（${activeDev.run.workspaceName}），请先停止`);
  if (built.has(ws.id)) throw new Error("该工作区已有构建版实例在运行，请先停止构建版");
  const env = { ...npmEnv(cfg), ISLAND_USER_DATA: ws.profileDir };
  const run = spawnCommand({
    command: "npm", args: ["run", "electron:dev"], shell: true,
    cwd: cfg.islandRepo, env, kind: "dev", ws, source, script: "electron:dev",
    label: `开发启动 · ${ws.name}`, workspaceId: ws.id, workspaceName: ws.name,
  });
  activeDev = { run, workspaceId: ws.id };
  return summary(run);
}

export function startBuilt(cfg, ws) {
  if (built.has(ws.id)) throw new Error("该工作区已有构建版实例在运行");
  if (activeDev?.workspaceId === ws.id) throw new Error("该工作区正在运行开发版，请先停止");
  const info = builtLaunchInfo(cfg);
  if (!info.available) throw new Error(info.reason);
  const env = { ...process.env, ISLAND_USER_DATA: ws.profileDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnCommand({
    command: info.command, args: info.args, cwd: info.kind==="external"?path.dirname(info.command):cfg.islandRepo, env, kind: "built", ws, source:info.record, script: "built",
    label: `构建版 · ${ws.name}`, workspaceId: ws.id, workspaceName: ws.name,
  });
  built.set(ws.id, { run, workspaceId: ws.id, workspaceName: ws.name });
  return summary(run);
}

export function devState() {
  return {
    running: !!activeDev,
    workspaceId: activeDev?.workspaceId || null,
    run: activeDev ? summary(activeDev.run) : null,
    built: [...built.values()].map(entry => ({
      workspaceId: entry.workspaceId,
      workspaceName: entry.workspaceName,
      run: summary(entry.run),
    })),
  };
}

export function actionState() {
  return activeTask ? summary(activeTask) : null;
}
