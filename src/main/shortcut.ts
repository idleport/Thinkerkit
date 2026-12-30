import { app, globalShortcut } from 'electron'
import { loadConfig, saveConfig } from './config'
import { readSelectedText } from './selection'
import { showTranslateWindow } from './translateWindow'
import {
  isKdeDesktop,
  getKdeShortcutStatus,
  registerKdeShortcut,
  clearKdeShortcut,
  triggerKdeShortcutNow
} from './kdeShortcut'

let status = { ok: false, accelerator: null, reason: '未初始化', backend: null }

export function getTranslateCommand() {
  return app.isPackaged
    ? `${process.execPath} --translate`
    : `${process.execPath} ${app.getAppPath()} --translate`
}

async function triggerFromSelection() {
  const t = loadConfig().translation
  try {
    const { text, truncated } = await readSelectedText(t.maxChars)
    showTranslateWindow({
      text,
      targetLang: t.targetLang,
      mode: t.triggerMode === 'auto' ? 'auto' : 'ask',
      truncated,
      previewOnly: false
    })
  } catch (err) {
    console.error('[shortcut] 读取选中文本失败:', err)
    showTranslateWindow({
      text: '',
      targetLang: t.targetLang,
      mode: t.triggerMode === 'auto' ? 'auto' : 'ask',
      truncated: false,
      previewOnly: false
    })
  }
}

function unregisterAllElectron() {
  try {
    globalShortcut.unregisterAll()
  } catch {
    /* ignore */
  }
}

function tryRegisterElectron(accelerator) {
  try {
    return Boolean(
      globalShortcut.register(accelerator, () => {
        triggerFromSelection()
      })
    )
  } catch (err) {
    console.error('[shortcut] register 抛错:', err)
    return false
  }
}

/** 从系统真实状态刷新快捷键状态（KDE 下查 KGlobalAccel，避免 Electron 假成功误导） */
export async function refreshShortcutStatus() {
  if (isKdeDesktop()) {
    try {
      status = await getKdeShortcutStatus()
      if (status.ok && status.accelerator) {
        saveConfig({ translation: { shortcut: status.accelerator } })
      }
      return status
    } catch (err) {
      status = { ok: false, accelerator: '', backend: 'kde', reason: '读取 KDE 快捷键状态失败：' + ((err && err.message) || String(err)) }
      return status
    }
  }
  return registerGlobalShortcut()
}

export function registerGlobalShortcut() {
  // KDE 下全局快捷键统一交给系统 KGlobalAccel 管理（Electron globalShortcut 在 Wayland 下会假成功）
  if (isKdeDesktop()) {
    unregisterAllElectron()
    return status
  }

  unregisterAllElectron()
  const t = loadConfig().translation
  if (!t.shortcut) {
    status = { ok: false, accelerator: '', backend: null, reason: '未设置快捷键' }
    return status
  }
  const ok = tryRegisterElectron(t.shortcut)
  status = ok
    ? { ok: true, accelerator: t.shortcut, backend: null, reason: '' }
    : { ok: false, accelerator: t.shortcut, backend: null, reason: '全局快捷键注册失败（可能被其他程序占用）' }
  return status
}

export async function registerShortcut(accelerator) {
  const acc = String(accelerator || '').trim()
  if (isKdeDesktop()) {
    const res = await registerKdeShortcut(acc, getTranslateCommand())
    if (res.ok) {
      saveConfig({ translation: { shortcut: res.accelerator } })
      status = { ok: true, accelerator: res.accelerator, reason: '', backend: 'kde' }
      return { ...status, message: `已注册到 KDE 系统全局快捷键：${res.accelerator}` }
    }
    status = { ok: false, accelerator: acc, reason: res.reason, backend: 'kde' }
    return { ...status, message: res.reason }
  }

  unregisterAllElectron()
  if (!acc) {
    status = { ok: false, accelerator: '', backend: null, reason: '快捷键不能为空' }
    return { ...status, message: '快捷键不能为空' }
  }
  const ok = tryRegisterElectron(acc)
  if (ok) {
    saveConfig({ translation: { shortcut: acc } })
    status = { ok: true, accelerator: acc, backend: null, reason: '' }
    return { ...status, message: `已注册全局快捷键 ${acc}` }
  }
  status = { ok: false, accelerator: acc, backend: null, reason: '注册失败（可能被其他程序占用）' }
  return { ...status, message: status.reason }
}

export async function clearShortcut() {
  if (isKdeDesktop()) {
    const res = await clearKdeShortcut()
    saveConfig({ translation: { shortcut: '' } })
    status = { ok: false, accelerator: '', reason: '已清除快捷键', backend: 'kde' }
    return {
      ...status,
      message:
        '已解绑所有触发本应用的快捷键（若你之前在 KDE 手动新建过条目，列表里可能留下一个未设键的空条目，可在系统设置里顺手删掉）'
    }
  }
  unregisterAllElectron()
  saveConfig({ translation: { shortcut: '' } })
  status = { ok: false, accelerator: '', backend: null, reason: '已清除快捷键' }
  return { ...status, message: '已清除并注销全局快捷键' }
}

export async function testShortcutNow(accelerator) {
  if (isKdeDesktop()) {
    return triggerKdeShortcutNow()
  }
  const acc = String(accelerator || getShortcutStatus().accelerator || '').trim()
  if (!acc) return { ok: false, message: '请先输入或按下快捷键' }
  try {
    globalShortcut.unregister(acc)
  } catch {
    /* ignore */
  }
  const ok = tryRegisterElectron(acc)
  return {
    ok,
    message: ok ? `快捷键 ${acc} 已生效：去其它窗口选中一段文本再按一次试试` : `快捷键 ${acc} 注册失败`
  }
}

export function getShortcutStatus() {
  return status
}

export function triggerFromSelectionNow() {
  return triggerFromSelection()
}
