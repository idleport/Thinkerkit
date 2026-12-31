import { app, BrowserWindow, ipcMain, clipboard, dialog } from 'electron'
import { join } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import {
  loadConfig,
  getPublicSettings,
  saveConfig,
  setApiKey,
  saveProviders,
  decryptProviderKey,
  encryptProviderKey,
  xdgDataDir,
  xdgStateDir
} from './config'
import { translate, translateWithProvider, translateWithConfig } from './translator'
import { showTranslateWindow, getTranslateInit, closeTranslateWindow, applyTranslateWindowSize } from './translateWindow'
import {
  registerGlobalShortcut,
  registerShortcut,
  clearShortcut,
  refreshShortcutStatus,
  testShortcutNow,
  triggerFromSelectionNow
} from './shortcut'
import { isKdeDesktop } from './kdeShortcut'
import { ensureTray, destroyTray, disposeTrayOnQuit, getAppIcon } from './tray'
import { runRegionScreenshot, registerScreenshotShortcut, clearScreenshotShortcut, getScreenshotShortcutInfo, restoreScreenshotShortcut, getPinFileByWebContentsId } from './screenshot'
import { registerOcrIpc } from './ocr'
import { migrateLegacyScreenshots } from './migrateLegacy'
import { registerPluginScheme, registerPluginProtocol, listPlugins, readPluginData, writePluginData, installPluginFromDir, uninstallPlugin } from './plugins'
import { applyProxy, getTranslateSession } from './netSession'
import { normalizeModels } from './modelsCore'

if (process.platform === 'linux') app.setDesktopName('thinkerkit.desktop')

// 插件协议特权必须在 app ready 之前登记
registerPluginScheme()

let mainWindow = null
let isQuitting = false

function getActiveProviderObject() {
  const t = loadConfig().translation
  if (Array.isArray(t.providers) && t.providers.length) {
    const idx = Number.isInteger(t.currentIndex) ? t.currentIndex : 0
    return t.providers[Math.min(idx, t.providers.length - 1)]
  }
  return t
}

function getAppInfo() {
  const isWayland = process.platform === 'linux' && Boolean(process.env.WAYLAND_DISPLAY)
  const translateCommand = app.isPackaged
    ? `${process.execPath} --translate`
    : `${process.execPath} ${app.getAppPath()} --translate`
  return { platform: process.platform, isWayland, translateCommand, version: app.getVersion() }
}

function uiPrefs() {
  const u = loadConfig().ui || {}
  return { closeToTray: Boolean(u.closeToTray), showOnStartup: u.showOnStartup !== false }
}

function quitApp() {
  isQuitting = true
  app.quit()
}

function syncTray() {
  const { closeToTray, showOnStartup } = uiPrefs()
  if (closeToTray || !showOnStartup) {
    ensureTray({
      onShow: () => focusMainWindow(false),
      onOpenSettings: () => focusMainWindow(true),
      onQuit: quitApp
    })
  } else {
    destroyTray()
  }
}

function focusMainWindow(openSettings = false) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(openSettings)
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  if (openSettings) mainWindow.webContents.send('app:openSettings')
}

function createWindow(openSettingsOnLoad = false) {
  const useSystemFrame = !loadConfig().ui || (loadConfig().ui as { useSystemTitleBar?: boolean }).useSystemTitleBar !== false
  const win = new BrowserWindow({
    width: 900,
    height: 640,
    minWidth: 760,
    minHeight: 520,
    frame: useSystemFrame,
    icon: getAppIcon(),
    backgroundColor: '#f5f7fa',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  mainWindow = win

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (openSettingsOnLoad) {
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) win.webContents.send('app:openSettings')
    })
  }
  if (devUrl) win.loadURL(devUrl)
  else win.loadFile(join(__dirname, '../renderer/index.html'))

  win.on('close', (e) => {
    if (!isQuitting && uiPrefs().closeToTray) {
      e.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  return win
}

/** 切换系统标题栏后重建主窗口并保留原尺寸位置（frame 仅在创建窗口时可指定） */
function recreateMainWindow() {
  const old = mainWindow
  const bounds = old && !old.isDestroyed() ? old.getBounds() : null
  mainWindow = null
  if (!old || old.isDestroyed()) return null
  if (old && !old.isDestroyed()) {
    old.removeAllListeners('close')
    old.removeAllListeners('closed')
    old.close()
  }
  const win = createWindow()
  if (bounds) win.setBounds(bounds)
  return win
}

function registerIpc() {
  ipcMain.handle('settings:get', async () => {
    const st = await refreshShortcutStatus()
    return {
      ...getPublicSettings(),
      shortcut: st.ok ? st.accelerator : '',
      shortcutStatus: st,
      info: getAppInfo()
    }
  })

  ipcMain.handle('settings:save', async (_e, patch) => {
    const p = patch || {}
    const { apiKey } = p
    const prevUseFrame = !loadConfig().ui || (loadConfig().ui as any).useSystemTitleBar !== false
    const uiPatch: { useSystemTitleBar?: boolean; closeToTray?: boolean; showOnStartup?: boolean } = {}
    const pp = p as { useSystemTitleBar?: boolean; closeToTray?: boolean; showOnStartup?: boolean }
    if (typeof pp.useSystemTitleBar === 'boolean') uiPatch.useSystemTitleBar = pp.useSystemTitleBar
    if (typeof pp.closeToTray === 'boolean') uiPatch.closeToTray = pp.closeToTray
    if (typeof pp.showOnStartup === 'boolean') uiPatch.showOnStartup = pp.showOnStartup
    if (Object.keys(uiPatch).length) saveConfig({ ui: uiPatch })

    // 多接口：传入 providers 时整体保存，并把新填的 Key 加密进对应项
    if (Array.isArray(p.providers)) {
      const withKeys = p.providers.map((item) => {
        const base = {
          id: item.id,
          kind: item.kind || 'openai',
          name: item.name,
          baseURL: item.baseURL,
          model: item.model,
          email: item.email || '',
          proxyMode: item.proxyMode,
          proxyProtocol: item.proxyProtocol,
          proxyHost: item.proxyHost,
          proxyPort: item.proxyPort,
          proxyBypass: item.proxyBypass
        }
        const key =
          typeof item.apiKey === 'string' && item.apiKey.length
            ? item.apiKey
            : typeof item.apiKey === 'string'
              ? ''
              : undefined
        if (key !== undefined) {
          if (key) Object.assign(base, encryptProviderKey(key))
          else Object.assign(base, { apiKeyEnc: null, apiKeyPlain: null })
        }
        return base
      })
      saveProviders(withKeys, p.currentIndex)
    }

    // 兼容旧扁平字段
    const clean = {}
    for (const k of ['targetLang', 'triggerMode', 'shortcut', 'popupAtCursor', 'maxChars', 'stylePrompt', 'popupWidth', 'popupHeight']) {
      if (p[k] !== undefined) clean[k] = p[k]
    }
    saveConfig({ translation: clean })
    if (typeof apiKey === 'string' && apiKey.length) setApiKey(apiKey)

    // 给每个接口应用其各自代理
    try {
      const pub = getPublicSettings()
      for (const prov of pub.providers) {
        await applyProxy(
          {
            proxyMode: prov.proxyMode,
            proxyProtocol: prov.proxyProtocol,
            proxyHost: prov.proxyHost,
            proxyPort: prov.proxyPort,
            proxyBypass: prov.proxyBypass
          },
          prov.id
        )
      }
    } catch (err) {
      console.error('[proxy] 应用代理失败:', err)
    }
    const status = isKdeDesktop() ? await refreshShortcutStatus() : registerGlobalShortcut()
    const nextUseFrame = !loadConfig().ui || loadConfig().ui.useSystemTitleBar !== false
    if (nextUseFrame !== prevUseFrame) recreateMainWindow()
    if (p.popupWidth !== undefined || p.popupHeight !== undefined) applyTranslateWindowSize()
    syncTray()
    return {
      ...getPublicSettings(),
      shortcut: status.ok ? status.accelerator : isKdeDesktop() ? '' : getPublicSettings().shortcut,
      shortcutStatus: status,
      info: getAppInfo()
    }
  })

  // ---- 快捷键注册 / 清除 / 测试 ----
  ipcMain.handle('shortcut:get', async () => refreshShortcutStatus())

  ipcMain.handle('shortcut:register', async (_e, payload) => {
    const acc = typeof payload === 'string' ? payload : payload && payload.accelerator
    return registerShortcut(acc)
  })

  ipcMain.handle('shortcut:clear', async () => clearShortcut())

  ipcMain.handle('shortcut:test', async (_e, payload) => {
    const acc = typeof payload === 'string' ? payload : payload && payload.accelerator
    return testShortcutNow(acc)
  })

  ipcMain.handle('provider:test', async (_e, payload) => {
    try {
      const rawProv = payload && payload.provider && typeof payload.provider === 'object' ? payload.provider : null
      let out
      if (rawProv) {
        const t = loadConfig().translation
        const stored = (t.providers || []).find((item) => item.id === rawProv.id)
        const apiKey = typeof rawProv.apiKey === 'string' && rawProv.apiKey.length
          ? rawProv.apiKey
          : (stored ? decryptProviderKey(stored) : '')
        await applyProxy({
          proxyMode: rawProv.proxyMode || 'direct',
          proxyProtocol: rawProv.proxyProtocol || 'http',
          proxyHost: rawProv.proxyHost || '127.0.0.1',
          proxyPort: rawProv.proxyPort || '17000',
          proxyBypass: rawProv.proxyBypass || ''
        }, rawProv.id || 'default')
        out = await translateWithConfig({
          id: rawProv.id,
          kind: rawProv.kind,
          email: rawProv.email,
          baseURL: rawProv.baseURL,
          model: rawProv.model,
          apiKey,
          stylePrompt: t.stylePrompt
        }, 'Hello, world!', t.targetLang || 'zh-CN')
      } else {
        const idx = payload && typeof payload.providerIndex === 'number'
        out = idx != null
          ? await translateWithProvider(idx, 'Hello, world!', 'zh-CN')
          : await translate('Hello, world!', 'zh-CN')
      }
      return { ok: true, message: `连接成功，示例译文：${out}` }
    } catch (err) {
      return { ok: false, message: (err && err.message) || String(err) }
    }
  })

  ipcMain.handle('models:list', async (_e, payload) => {
    const p = payload || {}
    const t = loadConfig().translation
    const base = String(p.baseURL || t.baseURL || '').replace(/\/+$/, '')

    let key =
      typeof p.apiKey === 'string' && p.apiKey.length
        ? p.apiKey
        : typeof p.providerIndex === 'number'
          ? decryptProviderKey((t.providers || [])[p.providerIndex])
          : decryptProviderKey(getActiveProviderObject())
    if (!key) return { ok: false, error: '尚未配置 API Key' }
    if (!base) return { ok: false, error: '未配置接口地址（baseURL）' }

    // 该接口自己的代理（未指定时用全局网络配置）
    const net = p.network || loadConfig().network
    const id =
      typeof p.providerIndex === 'number' && t.providers && t.providers[p.providerIndex]
        ? t.providers[p.providerIndex].id
        : 'default'
    try {
      const ses = await applyProxy(net, id)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15000)
      let res
      try {
        res = await ses.fetch(`${base}/models`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${key}` },
          signal: controller.signal
        })
      } finally {
        clearTimeout(timer)
      }

      if (!res.ok) {
        let detail = ''
        try {
          const j = await res.json()
          detail = (j && j.error && j.error.message) || JSON.stringify(j)
        } catch {
          try {
            detail = await res.text()
          } catch {
            /* ignore */
          }
        }
        if (res.status === 401) return { ok: false, error: 'API Key 无效或未授权（401）' }
        return { ok: false, error: `获取模型失败：${res.status}${detail ? ' ' + detail : ''}` }
      }

      const data = await res.json()
      const models = normalizeModels(data)
      return { ok: true, models }
    } catch (err) {
      const reason =
        err && err.name === 'AbortError' ? '请求超时（15 秒）' : (err && err.message) || String(err)
      return { ok: false, error: `获取模型失败：${reason}` }
    }
  })

  ipcMain.handle('proxy:test', async (_e, network) => {
    const started = Date.now()
    try {
      const ses = await applyProxy(network)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      let res
      try {
        res = await ses.fetch('https://www.gstatic.com/generate_204', {
          method: 'GET',
          signal: controller.signal
        })
      } finally {
        clearTimeout(timer)
      }
      const ms = Date.now() - started
      if (res && (res.status === 204 || res.ok)) {
        return { ok: true, message: `代理可用（${ms}ms）`, ms }
      }
      return { ok: false, message: `代理已连通但返回异常状态 ${res && res.status}`, ms }
    } catch (err) {
      const ms = Date.now() - started
      const reason = err && err.name === 'AbortError' ? '超时（10 秒），代理可能不通' : (err && err.message) || String(err)
      return { ok: false, message: `代理测试失败：${reason}`, ms }
    }
  })

  ipcMain.handle('translate:run', async (_e, payload) => {
    try {
      const text = payload && payload.text
      if (!text || !String(text).trim()) throw new Error('没有可翻译的文本')
      const translation = await translate(String(text), payload.targetLang)
      return { ok: true, translation }
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) }
    }
  })

  ipcMain.handle('translate:getInit', () => getTranslateInit())

  ipcMain.handle('translate:close', () => {
    closeTranslateWindow()
    return { ok: true }
  })

  ipcMain.handle('translate:openWithText', (_e, payload) => {
    const t = loadConfig().translation
    showTranslateWindow({
      text: (payload && payload.text) || '',
      targetLang: t.targetLang,
      mode: t.triggerMode
    })
    return { ok: true }
  })

  ipcMain.handle('clipboard:write', async (_e, text) => {
    await clipboard.writeText(String(text || ''))
    return { ok: true }
  })

  ipcMain.handle('screenshot:info', async () => {
    return { ...(await getScreenshotShortcutInfo()), savedShortcut: loadConfig().screenshot?.shortcut || '' }
  })
  ipcMain.handle('screenshot:register', async (_e, acc) => registerScreenshotShortcut(acc))
  ipcMain.handle('screenshot:clear', async () => clearScreenshotShortcut())
  ipcMain.handle('screenshot:captureNow', async () => {
    const w = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
    const wasVisible = Boolean(w && w.isVisible())
    if (wasVisible) w.hide()
    try {
      await new Promise((r) => setTimeout(r, 250))
      return await runRegionScreenshot()
    } finally {
      if (wasVisible && w && !w.isDestroyed()) w.show()
    }
  })

  registerOcrIpc({
    getPinFile: getPinFileByWebContentsId,
    writeClipboard: async (text) => clipboard.writeText(String(text || ''))
  })

  // 插件：自定义协议 + 清单 IPC（~/.local/share/thinkerkit/plugins/）
  registerPluginProtocol()
  ipcMain.handle('plugins:list', () => listPlugins())
  ipcMain.handle('pluginData:read', (_e, id: string, rel: string) => readPluginData(id, rel))
  ipcMain.handle('pluginData:write', (_e, id: string, rel: string, content: string) => writePluginData(id, rel, content))
  ipcMain.handle('plugins:install', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const r = await dialog.showOpenDialog(win || undefined, {
      title: '选择插件目录',
      properties: ['openDirectory']
    })
    if (r.canceled || !r.filePaths.length) return { ok: false, cancelled: true }
    return installPluginFromDir(r.filePaths[0])
  })
  ipcMain.handle('plugins:uninstall', async (e, id: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const info = listPlugins().find((p) => p.id === id)
    const name = info?.name || id
    const r = await dialog.showMessageBox(win || undefined, {
      type: 'warning',
      buttons: ['取消', '卸载'],
      defaultId: 0,
      cancelId: 0,
      message: `卸载插件「${name}」？`,
      detail: '会删除该插件的目录，包括插件自己的数据（data/），且无法恢复。'
    })
    if (r.response !== 1) return { ok: false, cancelled: true }
    return uninstallPlugin(id)
  })

  // XDG 便签（~/.local/share/thinkerkit/notes/notes.md）
  const notesPath = () => join(xdgDataDir(), 'notes', 'notes.md')
  ipcMain.handle('notes:get', () => {
    try {
      const f = notesPath()
      return existsSync(f) ? readFileSync(f, 'utf8') : ''
    } catch (err) {
      console.error('[notes] 读取失败:', err)
      return ''
    }
  })
  ipcMain.handle('notes:save', async (_e, text) => {
    try {
      mkdirSync(join(xdgDataDir(), 'notes'), { recursive: true })
      writeFileSync(notesPath(), String(text || ''), 'utf8')
      return { ok: true }
    } catch (err) {
      console.error('[notes] 保存失败:', err)
      return { ok: false, message: String(err && err.message || err) }
    }
  })

  // XDG 状态（~/.local/state/Thinkerkit/state.json）：主题 / 侧栏折叠
  const statePath = () => join(xdgStateDir(), 'state.json')
  ipcMain.handle('state:get', () => {
    try {
      const f = statePath()
      return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}
    } catch (err) {
      console.error('[state] 读取失败:', err)
      return {}
    }
  })
  ipcMain.handle('state:save', async (_e, patch) => {
    try {
      const f = statePath()
      let cur = {}
      if (existsSync(f)) {
        try { cur = JSON.parse(readFileSync(f, 'utf8')) } catch { cur = {} }
      }
      mkdirSync(xdgStateDir(), { recursive: true })
      writeFileSync(f, JSON.stringify({ ...cur, ...(patch || {}) }, null, 2), 'utf8')
      return { ok: true }
    } catch (err) {
      console.error('[state] 保存失败:', err)
      return { ok: false, message: String(err && err.message || err) }
    }
  })

  ipcMain.handle('app:info', () => getAppInfo())

  ipcMain.handle('app:openSettings', () => {
    focusMainWindow(true)
    return { ok: true }
  })
}

const isTranslateInvoke = process.argv.includes('--translate')
const isScreenshotInvoke = process.argv.includes('--screenshot')

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--screenshot')) runRegionScreenshot()
    else if (argv.includes('--translate')) triggerFromSelectionNow()
    else focusMainWindow(false)
  })

  app.whenReady().then(async () => {
    registerIpc()
    disposeTrayOnQuit()
    app.on('before-quit', () => {
      isQuitting = true
    })
    if (uiPrefs().showOnStartup) createWindow()
    syncTray()
    refreshShortcutStatus().catch(() => {})
    // 快捷键门禁：--translate/--screenshot 由快捷键触发，只有在应用已在运行时
    // 才会由「已有实例」经 second-instance 转发到这里执行翻译/截图。
    // 若本次是新进程直接拿到锁（说明应用未在运行），则不建窗、不翻译，直接退出，
    // 保证快捷键只在应用运行时可用，退出后按快捷键不会自动拉起应用。
    if (isTranslateInvoke || isScreenshotInvoke) {
      app.quit()
      return
    }
    // 旧数据归位：旧截图 → screenshots/，根目录 notes.md → notes/notes.md
    migrateLegacyScreenshots()
    // 启动时为每个已配置接口应用其代理
    try {
      const pub = getPublicSettings()
      for (const prov of pub.providers) {
        await applyProxy(
          {
            proxyMode: prov.proxyMode,
            proxyProtocol: prov.proxyProtocol,
            proxyHost: prov.proxyHost,
            proxyPort: prov.proxyPort,
            proxyBypass: prov.proxyBypass
          },
          prov.id
        )
      }
    } catch (err) {
      console.error('[proxy] 启动时应用代理失败:', err)
    }
    restoreScreenshotShortcut()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  const { closeToTray, showOnStartup } = uiPrefs()
  if (!closeToTray && showOnStartup && process.platform !== 'darwin') app.quit()
})
