# Island Launcher

面向 Windows 的 [Island](https://github.com/YileiHu/island) 开发启动器。选择工作区后，可以启动开发版或构建版，检查启动故障，生成测试数据并记录手测结果。

Launcher 有独立的源码、安装包、配置和版本。它通过本机路径调用 Island，两个仓库可以放在不同磁盘。只运行已有的 Island 构建版时，可以不下载 Island 源码。

[换机与备份](docs/migration.md) · [开发与打包](docs/development.md) · [架构与接口](docs/architecture.md) · [版本记录](CHANGELOG.md) · [AI 协作入口](AGENTS.md)

## 第一次使用

已有安装包时，运行 `IslandLauncher-Setup-<版本>.exe`。首次打开会进入「本机路径」，以后从顶栏可以重新设置。

| 使用方式 | 需要准备 | 进入工作台后 |
| --- | --- | --- |
| 日常开发 | Island 仓库、已安装的项目依赖、Node.js 和 npm | 选择工作区，点「启动开发」 |
| 独立运行构建版 | 已安装或已完整解包的 `Island.exe`、已有开发数据根 | 留空源码路径，绑定工作区后点「启动构建版」 |
| 测试与排错 | 完整开发环境及匹配当前源码的数据格式 | 从侧栏选择「空态」「异常文件」或「无法打开数据区」 |
| 只预览控件 | 带有 Showcase 的 Island 源码及依赖 | 顶栏点 Showcase，无需工作区 |

### 填写本机路径

1. **Launcher 数据目录**用于存放工作区登记、场景、日志和快照。首次使用可选专用空目录。已有数据时，选包含 `.launcher`、`profiles`、`roots` 的上层目录。请将它放在 Git 仓库和程序目录之外。
2. **Island 源码目录**选含 `package.json`、`electron/main.ts` 和 `electron/database.ts` 的 Island 项目根。首次准备开发环境时，在该项目中安装依赖并执行 `npm run rebuild`。
3. **构建版程序**可明确指定 `Island.exe`。留空时，使用源码项目的 `release/win-unpacked/Island.exe`，未找到时尝试 `dist` 加项目内的 Electron。
4. **Node.js 目录**通常留空。安装版找不到 npm 时，选择同时含 `node.exe` 和 `npm.cmd` 的文件夹。

源码或构建版至少填一项。桌面版可点「浏览」，浏览器版请直接粘贴绝对路径。只选可信项目和可执行文件，启动器会在所选目录运行本地代码。

### 绑定开发环境

**有现成的 island-dev** 时，点「新建工作区 → 填入本机 island-dev 的路径」。核对开发数据根和 profile 后保存。没有这个按钮时，可以手动选择。数据根含 `.island/manifest.json`，profile 存放设备设置和指向数据根的 `data-root.json`。每个工作区单独注入 `ISLAND_USER_DATA`。

**需要临时测试数据** 时，在开发环境中选择「空态 → 生成场景」。也可以先让 Island 自己初始化一个开发数据根，再用「新建工作区」绑定。请勿绑定正式数据、私密原件或正式媒体库。

**从旧电脑复制过数据** 时，先看[换机指南](docs/migration.md)。选择新目录后，通过「重新定位」确认工作区路径。仅克隆本仓库不会带回测试数据或本机设置。

## 从源码运行

克隆本仓库后，可用 Node.js 20+ 直接启动浏览器模式，无需安装 Launcher 的开发依赖。

```powershell
git clone https://github.com/YileiHu/island-launcher.git
Set-Location island-launcher
npm run start:open
```

桌面开发和打包推荐 Node.js 22.12 或更高的兼容版本。

```powershell
npm ci
npm run verify
npm run start:electron
```

使用 `npm run build:launcher` 生成安装包，输出到 `release/<版本>/`。实际发布由仓库维护者决定，普通构建不会自动上传。

## 日常操作

- 「启动自检」分别显示异常和提示数量。展开可查看详细原因，修复后点「重新检查」。窄窗口下可在顶部横向滚动选择工作区。
- 开发版使用 5173，同一时间只运行一个。构建版可在不同工作区并行。切换侧栏选择不会停止已有实例。
- 「检查与构建」调用所选 Island 项目的 npm 脚本。在 Launcher 仓库终端执行的 `npm run verify` 检查 Launcher 自身。
- 「启动诊断」结合本次运行与 profile 下的 `startup.log`。进程存活不保证主界面已成功打开。
- 手测可标记待测、通过、失败，填写备注并复制摘要。重置或还原会保留原场景快照，注意磁盘空间。
- 关闭桌面窗口会驻留托盘。退出前先从 Island 托盘关闭实例并等待任务完成。浏览器版默认监听 `127.0.0.1:5199`，可使用 `stop.cmd` 请求正常退出。

## 独立维护

在新 AI 项目中直接打开本仓库根目录，从 [AGENTS.md](AGENTS.md) 开始。日常修改、验证和打包不需要切换到 Island 主仓库。提交问题时，请隐去日志中的本机路径和私有数据。
