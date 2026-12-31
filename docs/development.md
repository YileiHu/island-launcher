# 开发、验证与打包

[首页](../README.md) · [架构速查](architecture.md) · [换机指南](migration.md)

## 开一个独立项目

将 AI 或编辑器项目根设为克隆得到的 `island-launcher` 文件夹，确认根目录有 `AGENTS.md`、`package.json`、`server.mjs`。日常修改只涉及这个仓库。本地程序需要使用 Island 时从「本机路径」连接。

| 命令 | 作用 |
| --- | --- |
| `npm start` | 只运行本地服务 |
| `npm run start:open` 或 `start.cmd` | 运行本地服务并打开浏览器 |
| `npm run start:electron` | 从源码启动桌面版，需先安装依赖 |
| `npm run verify` | 独立静态检查和临时数据回归 |
| `npm run build:launcher` | 校验、打包 Windows NSIS、校验解包文件 |

服务使用 Node 内置模块，普通验证无需启动 Island、Electron 或浏览器。桌面开发先安装 Node.js 和 npm，再运行 `npm ci`。锁文件中的 Electron 相关工具对 Node 版本有要求，推荐 22.12 或更高的兼容版本。

## 隔离开发数据

以下 PowerShell 示例只为当前窗口指定新的临时数据目录。先退出另一个 Launcher 桌面实例。使用新的数据根和测试素材，打开应用时显式确认配置。

```powershell
$env:ISLAND_LAUNCHER_HOME = Join-Path $env:TEMP ("island-session-" + [guid]::NewGuid())
$env:ISLAND_LAUNCHER_PORT = "5299"
npm run start:open
```

退出后关闭这个 PowerShell 窗口即可恢复常规环境。需要独立 Electron 桌面版时，使用同样的环境配置并运行 `npm run start:electron`。同一份数据目录不要同时启动两个服务。浏览器关闭后，有运行实例、任务或预览时服务会继续运行。

## 每次改动后

执行 `npm run verify`。入口在 `scripts/verify.mjs`，包含版本、脚本解析、静态文件、页面引用和生成器打包约定。数据测试在 `scripts/verify-data.mjs` 与 `scripts/verify-locations.mjs`，只使用各自新建的临时目录和合成文件。它们不运行真正的 Island，也不会启动图形界面。

### 手动验收清单

- [ ] **首次打开**　在独立的空环境中检查路径选择器、浏览器粘贴路径、无效目录提示、含空格或中文的目录。保存后重开仍指向同一位置。
- [ ] **独立构建版**　留空源码，选完整安装中的 Island.exe。绑定测试用数据根，确认没有开发服务也能启动。未知版本先核对格式。
- [ ] **开发启动**　验证开发依赖、5173 端口冲突、工作区隔离、受管实例停止确认、启动失败提示与完整日志。正常退出应通过 Island 托盘。
- [ ] **工作台**　窄窗口、键盘切换、路径弹窗取消、刷新时的输入焦点和快照选项，验证顶栏 Showcase 的复用及独立预览。
- [ ] **换机**　停机后复制临时目录并选择新位置。核对普通工作区与测试场景的路径建议。同 ID 能恢复，错误 ID 不改变指针。检查旧页面不能修改新工作区。
- [ ] **空态**　检查新建与导入入口。**异常文件**检查缺失、替换、错误编码、只读、损坏 PDF 和白板。**无法打开数据区**预期进入启动引导页。
- [ ] **手测与快照**　失败备注重开可见，重置及还原后历史可查。只在测试副本上验证中断、占用、回收和失败恢复。

## 应用图标

Launcher 使用独立的蓝白海岛灯塔图标。[透明母图](../assets/launcher-icon.png)单独保存。替换图标时，从同一母图导出 `public/icon.ico` 和 `public/island-icon.png`。ICO 包含 16、24、32、48、64、128、256 px 的透明 PNG，供 Windows 窗口、托盘、程序和安装包使用。网页图标与顶栏使用其中的 128 px PNG。运行和打包不需要 Island 仓库。

手动检查系统缩放 100% 和 200% 下的任务栏与托盘，再核对浏览器标签页、窗口顶栏与本机路径页。

## 生成安装包

1. 更新根目录 `package.json` 和 `package-lock.json` 的应用版本，记录用户可见变化，检查本机路径没有出现在代码和文档里。
2. Windows 上安装依赖并执行 `npm run build:launcher`。脚本使用项目内 Electron，保留独立运行的 Node 服务与生成器文件。每个版本单独输出目录。
3. 在 `release/<版本>/` 核对安装程序、blockmap 和解包目录。验包检查会确认 `resources/app/generator/entry.ts` 等文件存在。
4. 正常退出旧版，再由用户安装、手测和验收。源码与安装产物分开交付。构建默认关闭自动发布，需发 GitHub Release 时单独授权。

## 提交前

用 `git status --short --branch` 和 `git diff --cached` 核对改动范围。仅提交必要的源码、资源、文档和锁文件。检查当前 Git 根和 `origin`，防止误向 Island 主项目推送或将本机配置带入历史。
