# Island Launcher 项目约定

这是独立的 Windows 开发工具仓库。默认只在本仓库工作，用中文回复。代码、命令、路径和标识符保持原样。日常维护无需读取 Island 主项目的会话、私有文档或本机数据库。

## 进入项目

先看 `git status --short --branch`、`README.md` 和 `package.json`。按任务阅读下面的文档与代码。保留用户已经在做的修改。

| 任务 | 先读 | 主要入口 |
| --- | --- | --- |
| 首次配置、换机、工作区定位 | `docs/migration.md` | `src/locations.mjs`、`src/config.mjs`、`src/workspaces.mjs`、`public/settings.js` |
| 启动、诊断、产物和运行日志 | `docs/architecture.md` | `server.mjs`、`src/runner.mjs`、`src/builds.mjs`、`src/preflight.mjs` |
| 托盘、窗口、路径选择、预览 | `docs/architecture.md` | `launcher/`、`src/showcase.mjs` |
| 手测、场景和快照 | `docs/architecture.md` | `src/reviews.mjs`、`src/scenarios.mjs`、`src/scenarioStorage.mjs`、`src/offline.cjs`、`generator/entry.ts` |
| 工作台界面 | `docs/development.md` | `public/index.html`、`app.js`、`workbench.js`、`reviews.js`、`style.css` |
| 验证、打包、提交 | `docs/development.md` | `scripts/verify*.mjs`、`package.json`、`CHANGELOG.md` |

## 开发边界

- Launcher 使用原生 Node.js 模块、普通 HTML/CSS/JS 和 Electron 壳。保留纯 Node 浏览器入口。不要让 Launcher 安装或验证依赖某个固定的 Island 仓库路径。
- Island 是可配置的外部程序。只有涉及接口兼容时才查其对应源码。修改 Island 主项目需要用户另外明确授权。不要在当前仓库直接执行从 Island 继承来的发布命令。
- 不硬编码盘符、用户名或私人目录。不提交配置、日志、profile、数据库、快照、测试素材、构建产物或密钥。不得自动迁移、合并或重置用户数据。只在独立临时目录使用合成数据。
- 每个工作区对应独立 profile 和数据根。启动只对目标子进程注入 `ISLAND_USER_DATA`。校验指针、数据集 ID、真实路径、占用和场景归属。普通工作区仅能移除登记。破坏性场景操作先暂存、校验并保留可恢复副本。
- 本地服务只监听回环地址。新增写接口要校验请求来源、配置版本、并发状态与输入路径。不得插入任意命令。Electron 保持上下文隔离、沙箱和最小 preload 能力。
- 先查现有 `Button`、`pathField`、`patch`、`api`、`act` 和 CSS 变量。共享控件集中复用，保留键盘焦点、输入和滚动位置。动态文本用 `textContent` 或 `esc` 处理。

## 收尾

- 常规自动验证只跑本仓库的 `npm run verify`。不用 Playwright、CDP、截图、远程调试或另起 Electron 实例。界面和真实启动由用户手测，列出相关路径。
- 请求安装包时用 `npm run build:launcher`，核对安装包和内含生成器。同步版本、锁文件、使用说明及变更记录。不要自动上传安装包。
- 说明改动、复用与新增、验证结果和未覆盖部分。按用户授权提交或推送，目标为本仓库的 `origin/main`，不要强推。
