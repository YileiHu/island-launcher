# Launcher 架构与接口

[首页](../README.md) · [开发和验收](development.md) · [迁移](migration.md)

## 运行边界

```text
Electron 托盘与主窗口                  浏览器
  launcher/main.mjs                     │
  launcher/preload.cjs                  │
       └──────── public/ 工作台 ─────────┘
                   │ HTTP / 127.0.0.1
                server.mjs
        ┌──────────┼──────────────┐
    本机配置     工作区与场景     进程与日志
                                 │
                     npm / Island.exe / Electron
```

- `server.mjs` 是两种模式共用的入口。浏览器模式由页面心跳和任务维持。桌面模式由 `launcher/main.mjs` 通过 `fork` 启动托管服务。壳在数据盘离线时仍能启动，日志位于用户本机配置目录。
- 浏览器与桌面共用静态页面。桌面 preload 只提供打开 Showcase 与本机选择器。浏览器模式支持手工输入。主窗口不直接读磁盘或执行 npm。
- `public/app.js` 管轮询、操作和增量日志，`workbench.js` 管工作台，`settings.js` 管本机路径和绑定，`reviews.js` 管手测。脚本按 HTML 顺序加载，新增静态文件需在服务端白名单与验包清单中登记。
- 服务默认使用 5199。Island 开发服务固定 5173。Showcase 优先复用开发服务，独立预览用 Island 的 Vite 和 `showcase` 模式，从 5174 起寻找空闲端口。不打开业务数据库。

## 配置与状态

`src/config.mjs` 负责基础路径和 JSON 写入，`src/locations.mjs` 维护四个本机字段。无配置时只提供建议，确认前不会启动 Island 或检查其原生依赖。配置保存后清空旧目录的缓存，再加载现有工作区。

| 字段 | 解释 |
| --- | --- |
| `dataHome` | Launcher 数据目录，常规模式默认建议 `%LOCALAPPDATA%\IslandLauncher\IslandDev`。识别旧的开发 profile 时优先建议已有目录 |
| `islandRepo` | Island 源码根目录。开发和场景能力从这里解析依赖 |
| `builtExe` | 可选的 Island 构建版程序。显式路径优先，来源未知时启动需确认 |
| `nodeDir` | 可选的 Node.js 安装目录。仅在 npm 子进程的搜索路径中前置 |

`ISLAND_LAUNCHER_HOME` 固定根，并把偏好写入该目录的 `.launcher/machine.local.json`。用户常规偏好保存在 `%LOCALAPPDATA%\IslandLauncher\machine.json`。旧的 `.launcher/config.json` 只提供路径建议。`ISLAND_LAUNCHER_PORT` 只影响 Launcher。

`src/workspaces.mjs` 维护 `.launcher/workspaces.json`。普通记录保存根、profile、数据集 ID 和绑定时的数据目录。受管场景额外保存场景身份、数据格式和批次。换机时保留原路径作为证据，通过当前目录推算建议位置，用户确认后才改写。旧登记的迁移规则见[换机指南](migration.md)。

## 入口速查

| 接口 | 用途 |
| --- | --- |
| `GET /api/status` | 服务身份、版本、运行任务与准备状态，供停止脚本使用 |
| `GET /api/state` | 心跳、当前选择、自检、运行记录、手测和场景概览 |
| `GET /api/settings`、`POST /api/settings` | 本机路径读取和保存。运行中、准备中和独立预览占用时拒绝切换 |
| `POST /api/workspaces`、`POST /api/workspaces/:id/relocate` | 新建绑定、重新定位同一数据集 |
| `DELETE /api/workspaces/:id` | 普通工作区移除登记。受管场景使用 `?delete=1` 转入回收目录 |
| `POST /api/launch`、`POST /api/launch-built` | 启动开发或构建版 |
| `POST /api/scenarios/:id/generate` | 生成受管场景 |
| `POST /api/workspaces/:id/{snapshot,restore,reset,review}` | 创建和还原快照、重置、记录手测 |
| `POST /api/actions/:script/run` | 执行配置项目的 npm 脚本 |
| `GET /api/runs/:id/log`、`POST /api/runs/:id/stop` | 按字节偏移读取日志，确认后停止受管子进程 |
| `POST /api/open`、`POST /api/showcase` | 打开白名单位置或独立控件预览 |
| `POST /api/ui/close`、`POST /api/shutdown` | 页面离开、空闲时关闭服务 |

服务限制 Host 和写请求 Origin。设置、工作区、脚本和运行操作使用 `X-Launcher-Config` 携带当前配置版本。切换目录后旧页面必须刷新。版本用于识别陈旧请求。不要对外网开放服务，选择路径时只信任自己的源码和程序。

## 与 Island 的约定

- 开发版从配置的源码目录执行 `npm run electron:dev`。工作区 profile 通过 `ISLAND_USER_DATA` 注入。`data-root.json` 含 `root` 和 `id`，后者匹配数据根的 `.island/manifest.json`。数据格式以 Island 的 `electron/database.ts` 中 `ROOT_SCHEMA` 为准。最终完整性校验由 Island 执行。
- `src/preflight.mjs` 在 Island Electron 下用内存库验证 better-sqlite3，开发版与构建版分开计算阻塞原因。`src/builds.mjs` 记录由 Launcher 构建的程序、修订、数据格式和产物标识。指定外部程序时不能推断其数据格式。
- `src/runner.mjs` 跟踪一个开发实例、按工作区区分的构建实例以及一个脚本或场景任务。日志与元数据保存在 `.launcher/runs`。诊断读取对应 profile 下晚于本次启动的 `startup.log`。启动进程、数据根状态和用户手测结果分开处理。
- `src/scenarios.mjs` 从外部 Island 工程加载 Rolldown，使用 `@island` 别名将 `generator/entry.ts` 打包到该工程的 `node_modules/.cache/island-launcher/`。它依赖 Island 的 DataRoot、ManagedSettings、Catalog 和数据库函数。更新 Island 后如遇不兼容，先核对这些接口。
- `src/scenarioStorage.mjs` 校验路径、登记、指针和归属。`src/offline.cjs` 在 Island Electron 的 Node 模式下用独占事务探测 `.island/session.lock`，复制时保持锁。禁止仅凭锁文件存在判断占用。还原和重置先在同卷暂存并校验，登记表写入是完成标志。启动时根据 `pending-swap.json` 恢复未提交的切换。
- `src/reviews.mjs` 按场景批次、运行环境和清单内容保存历史。失败备注只进入本地手测记录，复制摘要需用户触发。更改检查项时同步稳定键及回归检查。
