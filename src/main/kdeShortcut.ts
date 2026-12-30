import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile, rm, readdir, access } from 'node:fs/promises'
import { join } from 'node:path'
import os from 'node:os'

const execFileAsync = promisify(execFile)

// Thinkerkit 自己管理的专属桌面快捷键条目（不碰用户手动建的 .desktop 文件）
export const MANAGED_DESKTOP_ID = 'thinkerkit-selection.desktop'
const MANAGED_FRIENDLY_NAME = 'Thinkerkit 选中文本'
const SHORTCUT_UNIQUE = '_launch'
const CONTEXT = 'default'

// Qt6 修饰键与特殊键码（普通 A-Z / 0-9 直接用大写 ASCII）
const MOD_BITS = {
  control: 0x04000000,
  shift: 0x02000000,
  alt: 0x08000000,
  meta: 0x10000000
}

const SPECIAL_KEYS = {
  space: 0x20,
  esc: 0x01000000,
  escape: 0x01000000,
  tab: 0x01000001,
  backspace: 0x01000003,
  return: 0x01000004,
  enter: 0x01000004,
  insert: 0x01000006,
  delete: 0x01000007,
  home: 0x01000010,
  end: 0x01000011,
  left: 0x01000012,
  up: 0x01000013,
  right: 0x01000014,
  down: 0x01000015,
  pageup: 0x01000016,
  pagedown: 0x01000017
}

const KEYCODE_TO_NAME = new Map(
  Object.entries(SPECIAL_KEYS)
    .filter(([k]) => k !== 'escape' && k !== 'enter')
    .map(([k, v]) => [v, capName(k)])
)
for (let i = 1; i <= 24; i++) KEYCODE_TO_NAME.set(0x01000030 + i - 1, `F${i}`)

function capName(s) {
  if (s === 'pageup') return 'PageUp'
  if (s === 'pagedown') return 'PageDown'
  if (s === 'backspace') return 'Backspace'
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function specialKeyCode(name) {
  const lower = name.toLowerCase()
  if (lower in SPECIAL_KEYS) return SPECIAL_KEYS[lower]
  const m = /^f([1-9]|1\d|2[0-4])$/i.exec(name)
  if (m) return 0x01000030 + Number(m[1]) - 1
  return null
}

/**
 * Electron accelerator -> Qt 单个 QKeySequence 整型（含修饰位）。
 * 例：CommandOrControl+Shift+X -> 0x04000000 | 0x02000000 | 0x58 = 100663384
 * 要求至少带一个修饰键，避免抢占普通打字按键。
 */
export function acceleratorToQtKey(accelerator) {
  const parts = String(accelerator || '')
    .split('+')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!parts.length) return null
  let mask = 0
  let mainKey = null
  for (const p of parts) {
    const low = p.toLowerCase()
    if (low === 'commandorcontrol' || low === 'cmdorctrl' || low === 'ctrl' || low === 'control') {
      mask |= MOD_BITS.control
    } else if (low === 'alt') {
      mask |= MOD_BITS.alt
    } else if (low === 'shift') {
      mask |= MOD_BITS.shift
    } else if (low === 'super' || low === 'meta' || low === 'cmd' || low === 'command') {
      mask |= MOD_BITS.meta
    } else if (mainKey === null) {
      if (p.length === 1) {
        const code = p.toUpperCase().charCodeAt(0)
        mainKey = code >= 32 && code <= 126 ? code : null
      } else {
        mainKey = specialKeyCode(p)
      }
    }
  }
  if (!mainKey || mask === 0) return null
  // JS 位运算结果为 32 位有符号数，>>0 无符号化保证返回正整数
  return (mask | mainKey) >>> 0
}

export function qtKeyToAccelerator(num) {
  const n = Number(num) >>> 0
  if (!n) return ''
  const parts = []
  if (n & MOD_BITS.control) parts.push('CommandOrControl')
  if (n & MOD_BITS.alt) parts.push('Alt')
  if (n & MOD_BITS.shift) parts.push('Shift')
  if (n & MOD_BITS.meta) parts.push('Super')
  const key = n & ~(MOD_BITS.control | MOD_BITS.shift | MOD_BITS.alt | MOD_BITS.meta)
  if (KEYCODE_TO_NAME.has(key)) parts.push(KEYCODE_TO_NAME.get(key))
  else if (key >= 0x20 && key <= 0x7e) parts.push(String.fromCharCode(key).toUpperCase())
  else return ''
  return parts.join('+')
}

export function isKdeDesktop() {
  return process.platform === 'linux' && /kde/i.test(process.env.XDG_CURRENT_DESKTOP || '')
}

function managedDesktopPath() {
  return join(os.homedir(), '.local', 'share', 'applications', MANAGED_DESKTOP_ID)
}

function componentObjectPath(desktopId) {
  // Qt D-Bus 对象路径段只允许字母、数字、下划线（KDE 会把 '.'、'-' 等都归一化成 '_'）
  return '/component/' + String(desktopId).replace(/[^a-zA-Z0-9_]/g, '_')
}

function actionArgs(desktopId) {
  return `['${desktopId}', '${SHORTCUT_UNIQUE}', '${CONTEXT}', '${MANAGED_FRIENDLY_NAME}']`
}

async function gdbus(args) {
  const { stdout } = await execFileAsync('gdbus', ['call', '--session', '--dest', 'org.kde.kglobalaccel', ...args], {
    timeout: 8000,
    maxBuffer: 4 * 1024 * 1024
  })
  return String(stdout || '').trim()
}

function parseKeyArray(out) {
  const m = /\[([^\]]*)\]/.exec(String(out || ''))
  if (!m || !m[1].trim()) return []
  return m[1]
    .split(',')
    .map((v) => Number(v.trim()))
    .filter((v) => Number.isFinite(v) && v > 0)
}

async function getKeys(desktopId) {
  try {
    const out = await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.shortcut', actionArgs(desktopId)])
    return parseKeyArray(out)
  } catch {
    return null // null 表示组件不存在或读取失败
  }
}

async function componentExists(desktopId) {
  try {
    await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.getComponent', desktopId])
    return true
  } catch {
    return false
  }
}

function runNoopBuildCache() {
  return execFileAsync('kbuildsycoca6', ['--noincremental'], { timeout: 15000 }).catch(() => {})
}

async function writeManagedDesktopFile(translateCommand) {
  const content = [
    '[Desktop Entry]',
    `Exec=${translateCommand}`,
    `Name=${MANAGED_FRIENDLY_NAME}`,
    'NoDisplay=true',
    'StartupNotify=false',
    'Type=Application',
    'X-KDE-GlobalAccel-CommandShortcut=true',
    ''
  ].join('\n')
  await writeFile(managedDesktopPath(), content, { mode: 0o644 })
}

/** 扫描所有带 X-KDE-GlobalAccel-CommandShortcut 的条目，读取当前生效键绑定 */
async function listDesktopShortcutEntries() {
  const dir = join(os.homedir(), '.local', 'share', 'applications')
  let files = []
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.desktop'))
  } catch {
    return []
  }
  const out = []
  for (const file of files) {
    try {
      const content = await readFile(join(dir, file), 'utf8')
      if (!content.includes('X-KDE-GlobalAccel-CommandShortcut=true')) continue
      const execLine = (content.match(/^Exec=(.*)$/m) || [])[1] || ''
      const keys = await getKeys(file)
      if (keys && keys.length) {
        out.push({ id: file, accelerator: qtKeyToAccelerator(keys[0]), exec: execLine })
      }
    } catch {
      /* skip */
    }
  }
  return out
}

export async function getKdeShortcutStatus() {
  const entries = await listDesktopShortcutEntries()
  const ours = entries.find((e) => e.id === MANAGED_DESKTOP_ID)
  const translateEntries = entries.filter((e) => e.exec.includes('--translate') || e.id === MANAGED_DESKTOP_ID)
  const best = ours || translateEntries[0] || null
  if (best) {
    return {
      ok: true,
      accelerator: best.accelerator,
      backend: 'kde',
      entries: translateEntries,
      reason: ''
    }
  }
  return { ok: false, accelerator: '', backend: 'kde', entries: translateEntries, reason: '未注册全局快捷键' }
}

export async function registerKdeShortcut(accelerator, translateCommand) {
  const acc = String(accelerator || '').trim()
  const qtKey = acceleratorToQtKey(acc)
  if (!acc || !qtKey) {
    return {
      ok: false,
      accelerator: acc,
      backend: 'kde',
      reason: '快捷键需包含至少一个修饰键（Ctrl / Alt / Shift / Super）再加一个字母、数字或功能键（如 CommandOrControl+Shift+X）'
    }
  }

  // 如果指向本应用 --translate 的绑定已经用了这个键（比如用户刚手动建的那条），直接视为已生效
  const existing = await listDesktopShortcutEntries()
  const sameTarget = existing.find((e) => e.accelerator === acc && (e.exec.includes('--translate') || e.id === MANAGED_DESKTOP_ID))
  if (sameTarget) {
    return { ok: true, accelerator: acc, backend: 'kde', reason: '' }
  }

  try {
    await writeManagedDesktopFile(translateCommand)
    runNoopBuildCache() // 后台更新 sycoca 缓存，不阻塞
    if (!(await componentExists(MANAGED_DESKTOP_ID))) {
      await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.doRegister', actionArgs(MANAGED_DESKTOP_ID)])
      await new Promise((r) => setTimeout(r, 300))
    }
    // flags=6 = SetPresent(2) | NoAutoloading(4)：
    // SetPresent 让 shortcut->setIsPresent(true) 真正向 KWin 注册按键监听（否则只写配置 isActive=false、按键无反应）；
    // NoAutoloading 保证在换键修改时强制使用新传入键值，不被自动加载旧键覆盖。
    const out = await gdbus([
      '--object-path',
      '/kglobalaccel',
      '--method',
      'org.kde.KGlobalAccel.setShortcut',
      actionArgs(MANAGED_DESKTOP_ID),
      `[${qtKey}]`,
      '6'
    ])
    const bound = parseKeyArray(out)
    if (bound.length && bound[0] === qtKey) {
      return { ok: true, accelerator: acc, backend: 'kde', reason: '' }
    }
    // 设置失败时查一下是谁占用了该键
    const holders = await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.getGlobalShortcutsByKey', String(qtKey)]).catch(() => '')
    const m = /"([^"]+)"\s*,\s*"([^"]+)"/.exec(holders)
    const owner = m ? m[2] : ''
    return {
      ok: false,
      accelerator: acc,
      backend: 'kde',
      reason: `该组合键已被系统或其它程序${owner ? `（${owner}）` : ''}占用，请换一个组合键后再注册`
    }
  } catch (err) {
    return { ok: false, accelerator: acc, backend: 'kde', reason: '写入 KDE 全局快捷键失败：' + ((err && err.message) || String(err)) }
  }
}

export async function clearKdeShortcut() {
  const entries = await listDesktopShortcutEntries()
  // 解绑我们自己的组件，以及任何指向本应用 --translate 的已生效绑定（不删用户手动建的 .desktop 文件）
  const idsToUnbind = new Set([MANAGED_DESKTOP_ID])
  for (const e of entries) {
    if (e.exec.includes('--translate')) idsToUnbind.add(e.id)
  }
  for (const id of idsToUnbind) {
    const act = actionArgs(id)
    await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.setShortcut', act, '[]', '0']).catch(() => {})
    await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.unRegister', act]).catch(() => {})
    if (id === MANAGED_DESKTOP_ID) {
      await gdbus(['--object-path', componentObjectPath(id), '--method', 'org.kde.kglobalaccel.Component.cleanUp']).catch(() => {})
    }
  }
  await rm(managedDesktopPath(), { force: true }).catch(() => {})
  runNoopBuildCache()
  return { ok: false, accelerator: '', backend: 'kde', reason: '已清除快捷键' }
}

/** 用 KGlobalAccel 的 invokeShortcut 立即触发一次已绑定动作（直接弹小窗验证） */
export async function triggerKdeShortcutNow() {
  const st = await getKdeShortcutStatus()
  if (!st.ok || !st.entries || !st.entries.length) {
    return { ok: false, message: '当前还没有生效的全局快捷键，请先点「注册」' }
  }
  // 优先触发我们管理的组件，其次触发任一绑定到本应用的条目
  const target = st.entries.find((e) => e.id === MANAGED_DESKTOP_ID) || st.entries[0]
  try {
    await gdbus([
      '--object-path',
      componentObjectPath(target.id),
      '--method',
      'org.kde.kglobalaccel.Component.invokeShortcut',
      SHORTCUT_UNIQUE
    ])
    return { ok: true, message: `已触发一次快捷键测试（当前绑定 ${st.accelerator}）：若屏幕上有选中文字，应弹出原文小窗` }
  } catch (err) {
    return { ok: false, message: '测试触发失败：' + ((err && err.message) || String(err)) }
  }
}

// ---------- 通用 KDE 命令快捷键绑定（供截图等第二组快捷键复用，不影响上方翻译专用函数） ----------
function argsFor(target) {
  return `['${target.id}', '${SHORTCUT_UNIQUE}', '${CONTEXT}', '${target.name}']`
}

function desktopPathFor(id) {
  return join(os.homedir(), '.local', 'share', 'applications', id)
}

async function writeBindingDesktop(target, command) {
  const content = [
    '[Desktop Entry]',
    `Exec=${command}`,
    `Name=${target.name}`,
    'NoDisplay=true',
    'StartupNotify=false',
    'Type=Application',
    'X-KDE-GlobalAccel-CommandShortcut=true',
    ''
  ].join('\n')
  await writeFile(desktopPathFor(target.id), content, { mode: 0o644 })
}

export async function getKdeBindingStatus(target) {
  const entries = await listDesktopShortcutEntries()
  const ours = entries.find((e) => e.id === target.id)
  const related = entries.filter((e) => e.exec.includes(target.flag) || e.id === target.id)
  const best = ours || related[0] || null
  if (best) return { ok: true, accelerator: best.accelerator, backend: 'kde', reason: '' }
  return { ok: false, accelerator: '', backend: 'kde', reason: '未注册全局快捷键' }
}

export async function registerKdeBinding(target, accelerator, command) {
  const acc = String(accelerator || '').trim()
  const qtKey = acceleratorToQtKey(acc)
  if (!acc || !qtKey) {
    return { ok: false, accelerator: acc, backend: 'kde', reason: '快捷键需包含至少一个修饰键（Ctrl / Alt / Shift / Super）再加一个主键（如 CommandOrControl+Shift+A）' }
  }
  try {
    await writeBindingDesktop(target, command)
    runNoopBuildCache()
    if (!(await componentExists(target.id))) {
      await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.doRegister', argsFor(target)])
      await new Promise((r) => setTimeout(r, 300))
    }
    const out = await gdbus([
      '--object-path',
      '/kglobalaccel',
      '--method',
      'org.kde.KGlobalAccel.setShortcut',
      argsFor(target),
      `[${qtKey}]`,
      '6'
    ])
    const bound = parseKeyArray(out)
    if (bound.length && bound[0] === qtKey) {
      return { ok: true, accelerator: acc, backend: 'kde', reason: '' }
    }
    return { ok: false, accelerator: acc, backend: 'kde', reason: '该组合键可能已被其它快捷键占用或注册未生效，请换一个组合键' }
  } catch (err) {
    return { ok: false, accelerator: acc, backend: 'kde', reason: '写入 KDE 全局快捷键失败：' + ((err && err.message) || String(err)) }
  }
}

export async function clearKdeBinding(target) {
  const entries = await listDesktopShortcutEntries()
  const ids = new Set([target.id])
  for (const e of entries) {
    if (e.exec.includes(target.flag)) ids.add(e.id)
  }
  for (const id of ids) {
    const act = `['${id}', '${SHORTCUT_UNIQUE}', '${CONTEXT}', '${target.name}']`
    await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.setShortcut', act, '[]', '0']).catch(() => {})
    await gdbus(['--object-path', '/kglobalaccel', '--method', 'org.kde.KGlobalAccel.unRegister', act]).catch(() => {})
    if (id === target.id) {
      await gdbus(['--object-path', componentObjectPath(id), '--method', 'org.kde.kglobalaccel.Component.cleanUp']).catch(() => {})
    }
  }
  await rm(desktopPathFor(target.id), { force: true }).catch(() => {})
  runNoopBuildCache()
  return { ok: false, accelerator: '', backend: 'kde', reason: '已清除快捷键' }
}
