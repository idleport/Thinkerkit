# Thinkerkit 项目说明（给开发者与 AI 协作者）

可扩展的桌面工具集（翻译、便签、计算器、设置等）。界面文案以中文为主。

## 技术栈与命令
- 技术栈：Electron 45 + electron-vite 6（Vite 8 / rolldown）+ React 19 + TypeScript。`package.json` 为 `"type": "commonjs"`，`src/` 源码为 TypeScript（`.ts/.tsx`，ESM 语法，由 electron-vite 打包输出到 `out/`）。
- 常用命令（在项目根目录执行）：
  - `npm run dev`：启动开发环境（electron-vite dev；`src/main` 改动会触发主进程重启，改动后确认页面已加载最新代码再测）。
  - `npm run build`：构建主进程、preload、渲染层到 `out/`（改动完成后必跑验证编译）。
  - `npm start`：预览运行构建产物（`electron-vite preview`）。
  - `npm run typecheck`：TypeScript 类型检查（`tsc --noEmit`）。
- 测试：仓库暂无自动化测试脚本（`npm test` 是占位）。纯逻辑模块（如 `src/main/kdeShortcut.ts` 的键码转换函数）可用 `tsc` 编译到临时目录后用 `node` 做单测；需要桌面人工验收的步骤明确标注「待用户实测」，不伪报已测。
- Git 纪律：未经许可不执行 `git commit` / `git push`；提交前审查 `git status` / `git diff`，只提交源码、配置与文档（`out/`、`node_modules/`、日志、密钥已由 `.gitignore` 排除）。

## 目录结构
- `src/main/`：Electron 主进程（窗口、IPC、配置、翻译、快捷键、网络会话）。
- `src/preload/index.ts`：通过 `contextBridge` 暴露白名单 API（`window.api`），渲染层不直接拿 Node/系统权限。
- `src/renderer/src/tools/`：工具页插件（`registry.ts` 注册，`settings.tsx` 是设置页）；`src/renderer/translate-popup.tsx` 是弹窗页（渲染入口 `src/renderer/translate.html`）。
- `docs/`：使用说明与实现交接文档。

## 不可违背的工程约束
1. **API Key 与网络安全**：API Key 用 `safeStorage` 加密落盘，只在主进程解密使用，绝不下发渲染层（渲染层只拿 `hasApiKey`）。代理只作用于各接口独立的网络 session（`netSession.ts`），不要影响应用主窗口网络与 HMR。
2. **KDE / Wayland 全局快捷键（重要红线）**：
   - **禁止依赖 Electron `globalShortcut` 做全局触发**：在本机 KDE Wayland 上它会返回 `true` 但按键永远不回调（假成功）。
   - 统一走 `src/main/kdeShortcut.ts`，用 `gdbus` 调用内嵌于 `kwin_wayland` 的 `org.kde.kglobalaccel`：
     - `setShortcut` 的 `flags` **必须传 `6`（`SetPresent=2 | NoAutoloading=4`）**。传 `0` 只会写入配置而不激活按键抓取（`isActive()` 为 `false`），表现为「点测试能弹、按真键没反应」。
     - 组件 D-Bus 对象路径段只允许字母、数字、下划线：所有非 `[a-zA-Z0-9_]` 字符（含 `.` 和 `-`）都要替换为 `_`；最稳妥用 `getComponent` 返回值核对。
   - 快捷键触发的命令为 `<electron> <appPath> --translate`，靠单实例锁把请求转发给**正在运行的** Thinkerkit 弹窗，因此使用时需保持 Thinkerkit 运行。
   - 详细契约见 [docs/快捷键功能实现交接.md](docs/快捷键功能实现交接.md)。
3. 更多参考：[docs/翻译功能使用说明.md](docs/翻译功能使用说明.md)、[docs/如何新增一个工具.md](docs/如何新增一个工具.md)。
