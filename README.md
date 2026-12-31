# Thinkerkit

一个面向 KDE Wayland 的桌面工具集：划词翻译、区域截图置顶贴图、离线文字识别与标注等。以自用为主，也欢迎他人使用。

## 功能概览

- **划词翻译**：框选屏幕上的文字，浮窗显示翻译结果，支持大模型 / DeepL / MyMemory 等多种方式。
- **区域截图置顶贴图**：框选截图后自动浮到屏幕最上方，可平移视野、以光标为中心缩放，支持马赛克、画笔、方框、箭头标注，以及撤销 / 清除。
- **离线文字识别（OCR）**：对贴图做文字识别，支持原文 / 译文切换与拉框选字复制。
- **其它工具**：计算器、便签，以及系统托盘驻留与全局快捷键。

## 环境要求

**当前主要面向 KDE Wayland 桌面**，以下能力绑定了 KDE 环境，非 KDE 系统可能无法工作：

- **截图**：依赖 KDE 自带的 `spectacle` 完成区域框选。
- **全局快捷键**：通过 KDE 的 `kglobalaccel`（D-Bus）注册，需 `gdbus` 命令。

**OCR（贴图文字识别）依赖本机自行安装的 RapidOCR**，应用不会自动安装：

```bash
uv tool install rapidocr --with onnxruntime
```

安装后需保证 `~/.local/share/uv/tools/rapidocr/bin/python` 存在。

## 安装与运行

需 Node.js 环境（项目使用 electron-vite 构建）。

```bash
npm install          # 安装依赖
npm run build        # 构建主进程 / preload / 渲染层到 out/
npm start            # 运行构建产物
```

开发模式（改动主进程会自动重启）：

```bash
npm run dev
```

## 使用说明

- **划词翻译**：使用划词翻译全局快捷键触发，识别屏幕文字并弹出翻译浮窗。
- **区域截图**：使用区域截图快捷键，框选后自动弹出置顶贴图；贴图底部工具栏可识别文字、翻译、标注、缩放、复制或保存。
- **贴图交互**：左键在图上拖动平移视野，滚轮以光标为中心缩放；点「识别文字」进入选字态，按 `Esc` 或点「原文」退回浏览态；用 `Alt` + 左键拖动可移动整个贴图窗口位置。
- **快捷键与配置**：可在应用内设置页中配置快捷键与各项参数。

## 插件

把插件目录放到 `~/.local/share/thinkerkit/plugins/<插件id>/`，重启应用后左侧导航就会多出这个工具。

一个插件只需要两个文件：

- `plugin.json`：`id`（必填，小写字母/数字/`-`/`_`）、`name`（必填）、`icon`（可选，`IconMap` 里的图标名，如 `Wrench`）、`description`、`order`、`version`、`entry`（默认 `index.js`）。
- `index.js`：ES module，`export default` 一个 React 组件。宿主把 React 和常用 hooks 注入到 `window.__thinkerkit`，插件**不需要 import React、也不需要构建**。

示例见 [examples/plugins/hello](examples/plugins/hello)。插件在宿主上下文中运行、可直接调用 `window.api`，属于受信任代码（与内置工具同级）；损坏或加载失败的插件会被跳过并记录日志，不影响其它工具。

插件自身的数据通过 `window.__thinkerkit.pluginData` 读写，落在该插件的 `~/.local/share/thinkerkit/plugins/<id>/data/` 目录内（路径越界会被拒绝）。

可在应用的「设置 → 插件」里启用或禁用插件，切换立即生效（禁用状态存在 `~/.local/state/thinkerkit/state.json` 的 `disabledPlugins`）；也可点「安装插件」选择本地插件目录安装，或点「卸载」删除插件（会连同插件的 `data/` 一起删除）。

## 数据存放位置（XDG）

- 配置：`~/.config/thinkerkit/thinkerkit.config.json`（含加密的 API Key）
- 手动保存的截图（贴图点「存图」）：`~/.local/share/thinkerkit/screenshots/`
- 便签：`~/.local/share/thinkerkit/notes/notes.md`
- 主题 / 侧栏折叠状态：`~/.local/state/thinkerkit/state.json`

区域截图的临时文件只写入系统临时目录，贴图关闭后自动删除；不点「存图」不会长期落盘。

## 项目结构

- `src/main/`：Electron 主进程（窗口、IPC、配置、翻译、快捷键、截图与 OCR）。
- `src/preload/index.ts`：通过 `contextBridge` 暴露白名单 API。
- `src/renderer/src/tools/`：工具页插件（计算器、便签、翻译、设置等）。
- `docs/`：使用说明与实现交接文档。

## 许可证

本项目基于 [MIT License](./LICENSE) 发布，自用为主，亦欢迎他人自由使用、修改与分发。
