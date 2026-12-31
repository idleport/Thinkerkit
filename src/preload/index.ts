import { contextBridge, ipcRenderer } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'

// 首屏渲染前同步读取已保存主题，供 HTML 内联脚本避免闪烁
function readInitialTheme() {
  try {
    const p = join(os.homedir(), '.local', 'state', 'thinkerkit', 'state.json')
    const st = JSON.parse(readFileSync(p, 'utf8'))
    if (st && (st.theme === 'light' || st.theme === 'dark')) return st.theme
  } catch {
    /* 读不到就用默认 */
  }
  return null
}

function subscribe(channel, cb) {
  const handler = (_event, payload) => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api = {
  initialTheme: readInitialTheme(),
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  },

  // 翻译
  translate: (text, targetLang) => ipcRenderer.invoke('translate:run', { text, targetLang }),

  // 设置
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  testProvider: (payload) => ipcRenderer.invoke('provider:test', payload),
  testProxy: (network) => ipcRenderer.invoke('proxy:test', network),
  listModels: (payload) => ipcRenderer.invoke('models:list', payload),

  // 快捷键注册 / 清除 / 测试
  getShortcut: () => ipcRenderer.invoke('shortcut:get'),
  registerShortcut: (accelerator) => ipcRenderer.invoke('shortcut:register', { accelerator }),
  clearShortcut: () => ipcRenderer.invoke('shortcut:clear'),
  testShortcut: (accelerator) => ipcRenderer.invoke('shortcut:test', { accelerator }),

  // 弹窗 / 应用内触发
  openTranslateWithText: (text) => ipcRenderer.invoke('translate:openWithText', { text }),
  getTranslateInit: () => ipcRenderer.invoke('translate:getInit'),
  closeTranslateWindow: () => ipcRenderer.invoke('translate:close'),

  // 其它
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  recognizePinText: () => ipcRenderer.invoke('ocr:recognizePin'),
  translatePinText: (knownText) => ipcRenderer.invoke('ocr:translatePin', knownText),
  exportPinImage: (mode, dataUrl) => ipcRenderer.invoke('pin:exportImage', mode, dataUrl),
  getPinCursorPos: () => ipcRenderer.invoke('pin:cursorPos'),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  openSettings: () => ipcRenderer.invoke('app:openSettings'),
  getScreenshotShortcut: () => ipcRenderer.invoke('screenshot:info'),
  registerScreenshotShortcut: (acc) => ipcRenderer.invoke('screenshot:register', acc),
  clearScreenshotShortcut: () => ipcRenderer.invoke('screenshot:clear'),
  captureScreenshotNow: () => ipcRenderer.invoke('screenshot:captureNow'),
  getNotes: () => ipcRenderer.invoke('notes:get'),
  saveNotes: (text) => ipcRenderer.invoke('notes:save', text),
  getState: () => ipcRenderer.invoke('state:get'),
  saveState: (patch) => ipcRenderer.invoke('state:save', patch),
  getPlugins: () => ipcRenderer.invoke('plugins:list'),
  pluginDataRead: (id, rel) => ipcRenderer.invoke('pluginData:read', id, rel),
  pluginDataWrite: (id, rel, content) => ipcRenderer.invoke('pluginData:write', id, rel, content),
  installPlugin: () => ipcRenderer.invoke('plugins:install'),
  uninstallPlugin: (id) => ipcRenderer.invoke('plugins:uninstall', id),

  // 事件订阅
  onShortcutStatus: (cb) => subscribe('shortcut:status', cb),
  onShortcutCaptured: (cb) => subscribe('shortcut:captured', cb),
  onOpenSettings: (cb) => subscribe('app:openSettings', cb),
  onTranslateInit: (cb) => subscribe('translate:init', cb)
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('[preload] exposeInMainWorld 失败:', error)
  }
} else {
  window.api = api
}
