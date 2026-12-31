import fs from "node:fs";
import path from "node:path";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, Menu, Tray, dialog, ipcMain, shell } from "electron";
import { machineDir } from "../src/config.mjs";

const LAUNCHER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ICON = path.join(LAUNCHER_ROOT, "public", "icon.ico");
const TRAY_ICON = process.platform === "win32" ? ICON : path.join(LAUNCHER_ROOT, "public", "island-icon.png");
const PORT = Number(process.env.ISLAND_LAUNCHER_PORT) || 5199;
const BASE_URL = `http://127.0.0.1:${PORT}/`;

let mainWindow = null;
let showcaseWindow = null;
let tray = null;
let serverChild = null;
let isQuitting = false;

function isLocalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  } catch {
    return false;
  }
}

function openExternal(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") shell.openExternal(value);
  } catch { /* 忽略非法链接 */ }
}

function startServer() {
  fs.mkdirSync(machineDir(),{recursive:true});
  const logPath = path.join(machineDir(), "launcher.log");
  const log = fs.createWriteStream(logPath, { flags: "a" });
  log.write(`\n[${new Date().toISOString()}] 启动 Island 开发启动器壳 v${app.getVersion()}\n`);
  const child = fork(path.join(LAUNCHER_ROOT, "server.mjs"), ["--managed"], {
    cwd: LAUNCHER_ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ISLAND_LAUNCHER_PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    windowsHide: true,
  });
  serverChild = child;
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", chunk => log.write(chunk));
  child.stderr?.on("data", chunk => log.write(chunk));

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`启动本地服务超时，请查看日志：${logPath}`)), 15_000);
    child.on("message", message => {
      if (message?.type === "ready") {
        finish(null, message.port || PORT);
      } else if (message?.type === "already-running") {
        finish(new Error(`已有旧版启动器在运行（v${message.version || "?"}），请先运行 stop.cmd 停止它，再重新打开。`));
      } else if (message?.type === "error") {
        finish(new Error(message.message || "本地服务启动失败"));
      }
    });
    child.once("error", error => finish(error));
    child.once("exit", code => {
      if (!settled) {
        finish(new Error(`本地服务启动失败（exit ${code}），请查看日志：${logPath}`));
      } else if (!isQuitting) {
        isQuitting = true;
        app.quit();
      }
    });
  });
}

async function quitLauncher() {
  if (isQuitting) return;
  isQuitting = true;
  try {
    const res=await fetch(`${BASE_URL}api/shutdown`, {
      method:"POST", headers:{origin:new URL(BASE_URL).origin},signal:AbortSignal.timeout(4000),
    });
    if (!res.ok) throw Error((await res.json()).error);
  } catch(error) {
    isQuitting=false;
    showMainWindow();
    dialog.showErrorBox("暂不能退出启动器",error.message);
    return;
  }
  const child = serverChild;
  if (child && child.exitCode === null) {
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* 已退出 */ }
        resolve();
      }, 2000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  app.quit();
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    title: "Island 开发启动器",
    icon: ICON,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(LAUNCHER_ROOT, "launcher", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("close", event => {
    if (isQuitting) return;
    event.preventDefault();
    if (!tray) { void quitLauncher(); return; }
    mainWindow.hide();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url===BASE_URL) return;
    event.preventDefault();
    openExternal(url);
  });
  mainWindow.loadURL(BASE_URL);
}

function createTray() {
  try {
    tray = new Tray(TRAY_ICON);
  } catch (error) {
    console.error("[launcher] 托盘创建失败，关闭窗口将直接退出：", error);
    tray = null;
    return;
  }
  tray.setToolTip("Island 开发启动器");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开启动器", click: () => showMainWindow() },
    {
      label: "打开控件预览",
      click: () => {
        openShowcase().catch(error => dialog.showErrorBox("无法打开控件预览", error?.message || String(error)));
      },
    },
    { type: "separator" },
    { label: "退出启动器", click: () => quitLauncher() },
  ]));
  tray.on("click", () => showMainWindow());
  tray.on("double-click", () => showMainWindow());
}

async function openShowcase() {
  const res = await fetch(`${BASE_URL}api/showcase`, {
    method: "POST",
    headers: { origin: `http://127.0.0.1:${PORT}`, accept: "application/json" },
    signal: AbortSignal.timeout(45_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.url) throw new Error(data?.error || `无法打开控件预览（${res.status}）`);
  if (!isLocalUrl(data.url)) throw new Error("控件预览地址不是本机地址，已拒绝打开");
  showShowcaseWindow(data.url);
}

function showShowcaseWindow(url) {
  if (showcaseWindow && !showcaseWindow.isDestroyed()) {
    showcaseWindow.loadURL(url);
    if (showcaseWindow.isMinimized()) showcaseWindow.restore();
    showcaseWindow.show();
    showcaseWindow.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: "Island 控件预览",
    icon: ICON,
    show: false,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  showcaseWindow = win;
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
  win.on("closed", () => {
    if (showcaseWindow === win) showcaseWindow = null;
  });
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    openExternal(target);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, target) => {
    if (isLocalUrl(target)) return;
    event.preventDefault();
    openExternal(target);
  });
  win.webContents.on("did-fail-load", (_event, code, description, validatedURL, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    if (!win.isDestroyed()) win.close();
    dialog.showErrorBox("无法打开控件预览", `加载失败：${description}（${code}）\n${validatedURL}\n请确认 Island 依赖完整后重试。`);
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const isDevTools = input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i");
    if (!isDevTools) return;
    win.webContents.toggleDevTools();
    event.preventDefault();
  });
  win.loadURL(url);
}

function requireLauncher(event) {
  if (!mainWindow || event.sender!==mainWindow.webContents || event.senderFrame!==mainWindow.webContents.mainFrame ||
      event.senderFrame.url!==BASE_URL) throw Error("请从启动器主窗口操作");
}

ipcMain.handle("paths:choose", async (event, kind) => {
  requireLauncher(event);
  if (!["directory","exe"].includes(kind)) throw Error("无效的路径类型");
  const result=await dialog.showOpenDialog(mainWindow,kind==="exe"
    ? {title:"选择 Island.exe",properties:["openFile"],filters:[{name:"Island",extensions:["exe"]}]}
    : {title:"选择文件夹",properties:["openDirectory","createDirectory"]});
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("showcase:open", async event => {
  requireLauncher(event);
  try {
    await openShowcase();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId("com.island.launcher");
  app.on("second-instance", () => showMainWindow());

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      await startServer();
    } catch (error) {
      dialog.showErrorBox("Island 开发启动器", error?.message || String(error));
      isQuitting = true;
      app.quit();
      return;
    }
    createMainWindow();
    createTray();
  });

  app.on("activate", () => showMainWindow());
  app.on("before-quit", event => {
    if (!isQuitting) { event.preventDefault(); void quitLauncher(); }
  });
  app.on("window-all-closed", () => { /* 托盘常驻，由托盘菜单或页面按钮退出 */ });
  app.on("will-quit", () => {
    if (serverChild && serverChild.exitCode === null) {
      try { serverChild.kill(); } catch { /* 已退出 */ }
    }
  });
}
