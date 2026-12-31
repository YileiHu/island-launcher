import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fork, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { LAUNCHER_ROOT, VERSION, samePath } from "./src/config.mjs";
import { loadConfig, saveConfig, deviceDev, validRepo } from "./src/locations.mjs";
import {
  addWorkspace, getWorkspace, inspectWorkspace, loadWorkspaces, removeWorkspace, relocateWorkspace,
} from "./src/workspaces.mjs";
import {
  actionState, builtLaunchInfo, devState, listActions, listRuns, readRunLog,
  startAction, startBuilt, startDev, stopRun, resetRunHistory,
} from "./src/runner.mjs";
import { invalidateProbe, project, runPreflight } from "./src/preflight.mjs";
import { SCENARIOS, generatorIssue, scenarioMeta, startScenario } from "./src/scenarios.mjs";
import { checkTarget, createSnapshot, install, listSnapshots, recover, restoreSnapshot, staging } from "./src/scenarioStorage.mjs";
import { review } from "./src/reviews.mjs";

const PUBLIC_DIR = path.join(LAUNCHER_ROOT, "public");
// Electron 壳以 --managed 启动本服务：生命周期交给壳，禁用"无页面自动退出"。
let MANAGED = process.argv.includes("--managed");

// 页面通过 /api/state?client=<id> 轮询保持在线；关闭标签页时 sendBeacon 通知。
// 没有在线页面且没有运行中的开发版/构建版/任务时自动退出，避免留下占用 5199 的孤儿进程。
const uiClients = new Map();
const CLIENT_TTL_MS = 180_000;
const AUTO_EXIT_DELAY_MS = 3000;
let sawClient = false;
let autoExitTimer = null;

function registerClient(id) {
  if (!id) return;
  sawClient = true;
  uiClients.set(id, Date.now());
  if (autoExitTimer) {
    clearTimeout(autoExitTimer);
    autoExitTimer = null;
  }
}

// A preview has no workspace, profile or data root. Share cold starts across tabs.
let preview;
async function showcaseUrl(cfg) {
  const devUrl = `http://localhost:${cfg.devPort}/showcase.html`;
  try {
    const page = await fetch(devUrl, { redirect: "error", signal: AbortSignal.timeout(1200) });
    if (page.ok && (await page.text()).includes("/src/dev/ControlShowcase.tsx")) return devUrl;
  } catch { /* No Island dev server. Start only Vite below. */ }
  if (preview?.repo === cfg.islandRepo) return preview.ready;
  if (!fs.existsSync(path.join(cfg.islandRepo, "showcase.html"))) throw new Error("Island 仓库中未找到 showcase.html");
  preview?.child.kill();
  const child = fork(path.join(LAUNCHER_ROOT, "src/showcase.mjs"), [], {
    cwd: cfg.islandRepo, windowsHide: true, stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("启动控件预览超时，请检查 Island 依赖"));
      child.kill();
    }, 30000);
    child.once("message", ({ port, error }) => {
      clearTimeout(timeout);
      if (error) reject(new Error(error));
      else resolve(`http://127.0.0.1:${port}/showcase.html`);
    });
    child.once("error", reject);
    child.once("close", () => {
      clearTimeout(timeout);
      if (preview?.child === child) preview = undefined;
      reject(new Error("控件预览已退出，请检查 Island 依赖"));
      maybeAutoShutdown();
    });
  });
  preview = { repo: cfg.islandRepo, child, ready };
  return ready;
}

function hasActiveRuns() {
  if (preview || preparing) return true;
  const dev = devState();
  return dev.running || dev.built.length > 0 || !!actionState();
}

function maybeAutoShutdown() {
  if (MANAGED) return;
  if (!sawClient || uiClients.size > 0 || autoExitTimer) return;
  if (hasActiveRuns()) return;
  autoExitTimer = setTimeout(() => {
    autoExitTimer = null;
    if (uiClients.size > 0 || hasActiveRuns()) return;
    console.log("没有打开的页面，且没有运行中的任务，启动器自动退出。");
    shutdown();
  }, AUTO_EXIT_DELAY_MS);
  autoExitTimer.unref?.();
}

const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/settings.js": ["settings.js", "text/javascript; charset=utf-8"],
  "/workbench.js": ["workbench.js", "text/javascript; charset=utf-8"],
  "/reviews.js": ["reviews.js", "text/javascript; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/island-icon.png": ["island-icon.png", "image/png"],
  "/lighthouse.jpg": ["lighthouse.jpg", "image/jpeg"],
  "/icons.svg": ["icons.svg", "image/svg+xml"],
};

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": body.length, "cache-control": "no-store" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > 64 * 1024) { reject(new Error("请求体过大")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(new Error("请求体不是有效 JSON")); }
    });
    req.on("error", reject);
  });
}

function openPath(target) {
  if (process.platform === "win32") {
    spawn("explorer.exe", [target], { detached: true, stdio: "ignore" }).unref();
  } else {
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [target], { detached: true, stdio: "ignore" }).unref();
  }
}

function runningState() {
  const dev = devState();
  const builtIds = new Set(dev.built.map(item => item.workspaceId));
  return { dev, builtIds };
}

function assertNotRunning(wsId, { dev, builtIds }) {
  if ((dev.running && dev.workspaceId === wsId) || builtIds.has(wsId)) {
    throw Object.assign(new Error("该工作区正在运行，请先停止开发版 / 构建版实例"), { status: 409 });
  }
}

let preparing=false;
let cached;
let recoveryError="";
function conflict(message) { throw Object.assign(Error(message),{status:409}); }
async function reserve(fn) {
  if (preparing) conflict("另一项操作正在准备，请稍后再试");
  preparing=true;
  cached=null;
  try { return await fn(); }
  finally { preparing=false; cached=null; }
}
function idle() {
  if (actionState()) conflict("请等待当前任务完成后再试");
}
function activeLabels() {
  const dev=devState();
  return [dev.run,...dev.built.map(i=>i.run),actionState()].filter(Boolean).map(r=>r.label);
}
let configId=randomUUID();
let cfg=loadConfig();
function bootstrap() {
  cached=null;
  invalidateProbe();
  configId=randomUUID();
  recoveryError="";
  if (cfg.configured) {
    try {
      fs.mkdirSync(path.join(cfg.dataHome,".launcher","runs"),{recursive:true});
      if (cfg.islandRepo) recover(cfg,SCENARIOS);
      else if (fs.existsSync(path.join(cfg.dataHome,".launcher/pending-swap.json"))) {
        recoveryError="请指定 Island 源码以恢复未完成的场景操作";
      }
    } catch(error) { recoveryError="未完成的场景切换无法恢复，请退出所有 Island 实例后重开启动器。"+error.message; }
  }
}
function checkRequest(req) {
  if (req.headers["x-launcher-config"]!==configId) conflict("配置已变化，请刷新页面确认当前工作区");
}
export async function handleApi(req, res, url) {
  const method = req.method || "GET";
  const parts = url.pathname.split("/").filter(Boolean);

  const origins = ["127.0.0.1","localhost"].map(h=>h+":"+cfg.launcherPort);
  if (!origins.includes(req.headers.host) || (method!=="GET" && !origins.some(h=>req.headers.origin==="http://"+h))) {
    return sendJson(res,403,{error:"仅接受本机启动器请求"});
  }
  if (method==="GET" && url.pathname==="/api/status") {
    return sendJson(res,200,{app:"island-launcher",version:VERSION,active:activeLabels(),preparing});
  }
  if (method==="GET" && url.pathname==="/api/settings") {
    return sendJson(res,200,{config:cfg,configId,device:deviceDev()});
  }
  if (method==="POST" && url.pathname==="/api/settings") {
    const body=await readBody(req);
    checkRequest(req);
    const active=activeLabels();
    if (preparing || active.length) conflict("更换路径前请先停止："+active.join("、"));
    if (preview) conflict("请关闭 Showcase 并等待独立预览服务退出后再保存");
    if (body.confirm!==true) conflict("请确认所选目录是可信的本机项目");
    cfg=saveConfig(body);
    resetRunHistory();
    bootstrap();
    return sendJson(res,200,{config:cfg,configId});
  }
  if (method==="GET" && url.pathname==="/api/state" && !cfg.configured) {
    registerClient(url.searchParams.get("client"));
    return sendJson(res,200,{version:VERSION,config:cfg,configId});
  }
  if (!cfg.configured && !["/api/ui/close","/api/shutdown"].includes(url.pathname))
    conflict("请先在本机路径中完成配置");
  if (method === "POST" && url.pathname === "/api/showcase") {
    if (!validRepo(cfg.islandRepo)) conflict("Showcase 需要 Island 源码目录");
    // Electron 壳请求 JSON 拿地址后自己开独立窗口；浏览器模式仍 303 跳转新标签页。
    const wantsJson = String(req.headers.accept || "").includes("application/json");
    try {
      const target = await showcaseUrl(cfg);
      if (wantsJson) return sendJson(res, 200, { url: target });
      res.writeHead(303, { location: target, "cache-control": "no-store" });
      res.end();
    } catch (error) {
      if (wantsJson) throw Object.assign(new Error(error.message), { status: 503 });
      res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
      res.end(`无法打开 Showcase，请返回启动器重试。\n${error.message}`);
    }
    return;
  }

  if (method === "GET" && url.pathname === "/api/state") {
    registerClient(url.searchParams.get("client"));
    const { dev, builtIds } = runningState();
    const list = loadWorkspaces(cfg);
    const requestedConfig=configId;
    const selected=url.searchParams.get("workspaceId");
    const workspaceId = list.find(w=>w.id===selected)?.id || (SCENARIOS.some(s=>s.workspaceId===selected)?"":list[0]?.id || "");
    const schema=project(cfg.islandRepo).schema;
    const workspaces = list.map(ws => {
      const info = inspectWorkspace(cfg, ws, { islandSchema:schema,devRunning: dev.running && dev.workspaceId === ws.id });
      info.devRunning = dev.running && dev.workspaceId === ws.id;
      info.builtRunning = builtIds.has(ws.id);
      info.running = info.devRunning || info.builtRunning;
      if (ws.managed && ws.id===workspaceId && !recoveryError) info.snapshots = listSnapshots(cfg, ws.id);
      return info;
    });
    const activeTask = actionState();
    const key=JSON.stringify([cfg.islandRepo,workspaceId,dev.workspaceId,activeTask?.id]);
    const force=url.searchParams.has("force");
    if (force) {invalidateProbe(); project(cfg.islandRepo,true);}
    if (force || cached?.key!==key || Date.now()-cached.at>12000) {
      cached={key,at:Date.now(),promise:runPreflight(cfg, workspaceId, dev.running)};
    }
    const preflight=await cached.promise;
    if (requestedConfig!==configId) conflict("配置已改变，正在刷新");
    const runs=listRuns();
    const issue=generatorIssue(cfg);
    const current=workspaces.find(w=>w.id===workspaceId);
    let reviews=[],reviewError="";
    if (current?.managed && !recoveryError) {
      try { reviews=review(cfg,current,scenarioMeta(current.id),runs); }
      catch(e){reviewError=e.message;}
    }
    return sendJson(res, 200, {
      version: VERSION,
      config:cfg,configId,device:deviceDev(),
      workspaces,
      dev,
      activeAction: activeTask,
      runs,reviews,reviewError,recoveryError,preparing,workspaceId,
      actions: listActions(cfg.islandRepo),
      preflight,
      scenarios: SCENARIOS.map(meta=>({...meta,issue})),
      built: builtLaunchInfo(cfg),
    });
  }

  if (method === "POST" && url.pathname === "/api/ui/close") {
    const { clientId } = await readBody(req);
    if (clientId) uiClients.delete(String(clientId));
    maybeAutoShutdown();
    return sendJson(res, 200, { ok: true });
  }

  if (method === "POST" && url.pathname === "/api/shutdown") {
    const active=activeLabels();
    if (active.length || preparing) conflict("请在 Island 托盘正常退出实例并结束任务后再退出启动器。"+active.join("、"));
    preparing=true;
    sendJson(res, 200, { ok: true });
    setTimeout(() => shutdown(), 120);
    return;
  }

  if (method!=="GET") checkRequest(req);
  if (method!=="GET" && (recoveryError || fs.existsSync(path.join(cfg.dataHome,".launcher/pending-swap.json")))) {
    conflict(recoveryError || "未完成的场景操作，请先退出 Island 并重开启动器");
  }

  if (method==="POST" && parts[1]==="workspaces" && parts[3]==="relocate") {
    const input=await readBody(req);
    checkRequest(req);
    return reserve(()=>{
      idle();
      const id=decodeURIComponent(parts[2]);
      assertNotRunning(id,runningState());
      const ws=getWorkspace(cfg,id);
      const meta=ws?.managed?scenarioMeta(id):null;
      return sendJson(res,200,relocateWorkspace(cfg,id,input,meta));
    });
  }
  if (method==="POST" && url.pathname==="/api/workspaces") {
    const body=await readBody(req);
    checkRequest(req);
    return reserve(()=>sendJson(res,200,{workspace:addWorkspace(cfg,body)}));
  }

  if (method==="POST" && parts[1]==="workspaces" && parts[3]==="review") {
    const body=await readBody(req);
    checkRequest(req);
    const ws=getWorkspace(cfg,decodeURIComponent(parts[2]));
    if (!ws?.managed) conflict("只能记录测试场景");
    return sendJson(res,200,{reviews:review(cfg,ws,scenarioMeta(ws.id),listRuns(),body)});
  }

  const generate=method==="POST" && parts[1]==="scenarios" && parts[3]==="generate";
  const remove=method==="DELETE" && parts[1]==="workspaces" && parts[2] && !parts[3];
  if (generate || remove || (method==="POST" && parts[1]==="workspaces" && ["restore","reset","snapshot"].includes(parts[3]))) {
    const body=method==="POST"?await readBody(req):{};
    checkRequest(req);
    if ((!remove || url.searchParams.get("delete")==="1") && !validRepo(cfg.islandRepo)) conflict("场景操作需要有效的 Island 源码目录");
    return reserve(async()=>{
      idle();
      const key=decodeURIComponent(parts[2]);
      const id=generate?scenarioMeta(key).workspaceId:key;
      assertNotRunning(id,runningState());
      if (remove && url.searchParams.get("delete")!=="1") {
        return sendJson(res,200,{workspaces:removeWorkspace(cfg,id)});
      }
      const meta=scenarioMeta(id);
      if (meta.workspaceId!==id) conflict("工作区编号不符");
      if (generate || parts[3]==="reset") return sendJson(res,200,{run:await startScenario(cfg,meta,!generate)});
      if (remove) {
        const {ws}=checkTarget(cfg,meta,true);
        return sendJson(res,200,install(cfg,meta,staging(cfg),null,ws,"remove"));
      }
      if (parts[3]==="snapshot") return sendJson(res,200,{snapshot:createSnapshot(cfg,meta)});
      return sendJson(res,200,{restored:restoreSnapshot(cfg,meta,String(body.snapshotId||""))});
    });
  }

  if (method==="POST" && ["/api/launch","/api/launch-built"].includes(url.pathname)) {
    const {workspaceId,allowUnknown}=await readBody(req);
    checkRequest(req);
    return reserve(async()=>{
      if (actionState()?.workspaceId===workspaceId) conflict("场景正在生成");
      const built=url.pathname.endsWith("-built");
      const checks=await runPreflight(cfg,workspaceId,devState().running);
      const ws=getWorkspace(cfg,workspaceId);
      if (!ws) conflict("工作区不存在");
      const errors=inspectWorkspace(cfg,ws).issues.map(i=>i.message).concat(built?checks.builtErrors:checks.devErrors);
      if (errors.length) conflict([...new Set(errors)].join("；"));
      if (built && !builtLaunchInfo(cfg).known && allowUnknown!==true) conflict("当前构建来源未知，请刷新并确认");
      const run=built?startBuilt(cfg,ws):startDev(cfg,ws,checks.git);
      return sendJson(res,200,{run});
    });
  }

  if (method === "POST" && parts[0] === "api" && parts[1] === "actions" && parts[3] === "run") {
    if (!validRepo(cfg.islandRepo)) conflict("运行脚本需要有效的 Island 源码目录");
    const script = decodeURIComponent(parts[2]);
    const run = await reserve(()=>startAction(cfg, script));
    if (script === "rebuild") invalidateProbe();
    return sendJson(res, 200, { run });
  }

  if (method === "POST" && parts[0] === "api" && parts[1] === "runs" && parts[3] === "stop") {
    if ((await readBody(req)).confirm!==parts[2]) conflict("请确认强制停止目标");
    checkRequest(req);
    return sendJson(res, 200, { ok: stopRun(parts[2]) });
  }

  if (method === "GET" && parts[0] === "api" && parts[1] === "runs" && parts[3] === "log") {
    const data = readRunLog(parts[2], Number(url.searchParams.get("offset")) || 0);
    if (!data) throw Object.assign(new Error("运行记录不存在"), { status: 404 });
    return sendJson(res, 200, data);
  }

  if (method === "POST" && url.pathname === "/api/open") {
    const { target, workspaceId } = await readBody(req);
    checkRequest(req);
    const ws = workspaceId ? getWorkspace(cfg, workspaceId) : null;
    const map = {
      root: ws?.rootPath,
      startup: ws && path.join(ws.profileDir,"startup.log"),
      transactions: path.join(cfg.dataHome,".launcher","transactions"),
      profile: ws?.profileDir,
      repo: cfg.islandRepo,
      dataHome: cfg.dataHome,
      release: cfg.builtExe ? path.dirname(cfg.builtExe) : cfg.islandRepo && path.join(cfg.islandRepo, "release"),
      logs: path.join(cfg.dataHome, ".launcher", "runs"),
      snapshots: path.join(cfg.dataHome, "snapshots"),
    };
    const dir = Object.hasOwn(map,target) && map[target];
    if (!dir) throw Object.assign(new Error("未知的打开目标"), { status: 400 });
    if (!fs.existsSync(dir)) throw Object.assign(new Error(`目录不存在：${dir}`), { status: 400 });
    openPath(dir);
    return sendJson(res, 200, { ok: true, path: dir });
  }

  return sendJson(res, 404, { error: "接口不存在" });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    const entry = STATIC_FILES[url.pathname];
    if (!entry) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const file = path.join(PUBLIC_DIR, entry[0]);
    const body = fs.readFileSync(file);
    res.writeHead(200, { "content-type": entry[1], "content-length": body.length, "cache-control": "no-store" });
    res.end(body);
  } catch (error) {
    if (res.headersSent) { res.end(); return; }
    sendJson(res, error.status || 500, { error: error.message || String(error) });
  }
});

function shutdown() {
  preview?.child.kill();

  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 800).unref();
}

function openBrowser(url) {
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "", url], { windowsHide: true, stdio: "ignore", detached: true }).unref();
  else openPath(url);
}

server.on("error", async error => {
  if (error.code !== "EADDRINUSE") throw error;
  const url = `http://127.0.0.1:${cfg.launcherPort}/`;
  try {
    const res = await fetch(`${url}api/status`, { signal: AbortSignal.timeout(1500) });
    const data = await res.json();
    if (res.ok && data?.version && data.app==="island-launcher") {
      if (MANAGED) {
        process.send?.({ type: "already-running", version: data.version, url });
        process.exit(0);
      }
      console.log(`启动器已在运行（v${data.version}），直接打开现有页面：${url}`);
      if (process.argv.includes("--open")) openBrowser(url);
      process.exit(0);
    }
  } catch { /* 不是本启动器占用 */ }
  const message = `端口 ${cfg.launcherPort} 被其他程序占用，且不是本启动器。请关闭占用程序，或指定 ISLAND_LAUNCHER_PORT 后重试。`;
  if (MANAGED) {
    process.send?.({ type: "error", message });
    process.exit(1);
  }
  console.error(message);
  process.exit(1);
});
// Importing the API for verification must not open a port or install process handlers.
if (import.meta.main ?? (process.argv[1] && samePath(fs.realpathSync.native(process.argv[1]), path.join(LAUNCHER_ROOT,"server.mjs")))) {
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  if (MANAGED) {
    process.on("disconnect", () => {
      // Keep managed children alive after a shell crash. The browser can reconnect.
      MANAGED=false;
      sawClient=true;
      maybeAutoShutdown();
    });
  }


  setInterval(() => {
    const cutoff = Date.now() - CLIENT_TTL_MS;
    for (const [id, seen] of uiClients) if (seen < cutoff) uiClients.delete(id);
    maybeAutoShutdown();
  }, 15_000).unref();

  server.listen(cfg.launcherPort, "127.0.0.1", () => {
    bootstrap();
    const address = `http://127.0.0.1:${cfg.launcherPort}/`;
    process.send?.({ type: "ready", port: cfg.launcherPort, version: VERSION });
    console.log(`Island 开发启动器 v${VERSION}`);
    console.log(`  UI:       ${address}`);
    console.log(`  Island:   ${cfg.islandRepo}`);
    console.log(`  数据目录: ${cfg.dataHome}`);
    if (MANAGED) console.log("  由 Island 启动器壳托管：关闭窗口最小化到托盘，从托盘或页面按钮退出。");
    else console.log("  关闭所有页面后服务会自动退出；也可点页面右上角「退出启动器」或运行 stop.cmd。");
    if (process.argv.includes("--open")) openBrowser(address);
  });
}
