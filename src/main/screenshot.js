import { app, BrowserWindow, globalShortcut, clipboard, ClipboardItem, nativeImage, screen } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { mkdirSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { writeFile, rm } from 'node:fs/promises'
import { loadConfig, saveConfig } from './config'
import { isKdeDesktop, getKdeBindingStatus, registerKdeBinding, clearKdeBinding } from './kdeShortcut.js'

const SHOT_TARGET = {
  id: 'thinkerkit-screenshot.desktop',
  name: 'Thinkerkit 区域截图',
  flag: '--screenshot'
}

let electronShotStatus = { ok: false, accelerator: '', reason: '' }
let isCapturing = false
const pinWindows = new Set()

function savedShotShortcut() {
  return (loadConfig().screenshot && loadConfig().screenshot.shortcut) || ''
}

export function getScreenshotCommand() {
  return app.isPackaged
    ? `${process.execPath} --screenshot`
    : `${process.execPath} ${app.getAppPath()} --screenshot`
}

function registerElectronShot(acc) {
  try {
    globalShortcut.unregister(acc)
  } catch {
    /* ignore */
  }
  try {
    return Boolean(globalShortcut.register(acc, () => runRegionScreenshot()))
  } catch {
    return false
  }
}

export async function getScreenshotShortcutInfo() {
  if (isKdeDesktop()) {
    const st = await getKdeBindingStatus(SHOT_TARGET)
    return st
  }
  return { ...electronShotStatus, backend: 'electron' }
}

export async function registerScreenshotShortcut(accelerator) {
  const acc = String(accelerator || '').trim()
  if (isKdeDesktop()) {
    const res = await registerKdeBinding(SHOT_TARGET, acc, getScreenshotCommand())
    if (res.ok) saveConfig({ screenshot: { shortcut: res.accelerator } })
    return { ...res, message: res.ok ? `截图快捷键已生效：${res.accelerator}` : res.reason }
  }
  if (!acc) return { ok: false, accelerator: '', reason: '快捷键不能为空', message: '快捷键不能为空' }
  const ok = registerElectronShot(acc)
  electronShotStatus = { ok, accelerator: acc, reason: ok ? '' : '快捷键注册失败（可能被占用）' }
  if (ok) saveConfig({ screenshot: { shortcut: acc } })
  return { ...electronShotStatus, message: ok ? `截图快捷键已生效：${acc}` : electronShotStatus.reason }
}

export async function clearScreenshotShortcut() {
  if (isKdeDesktop()) {
    const res = await clearKdeBinding(SHOT_TARGET)
    saveConfig({ screenshot: { shortcut: '' } })
    return { ...res, message: '已清除截图快捷键' }
  }
  const prev = electronShotStatus.accelerator
  if (prev) {
    try {
      globalShortcut.unregister(prev)
    } catch {
      /* ignore */
    }
  }
  electronShotStatus = { ok: false, accelerator: '', reason: '已清除快捷键' }
  saveConfig({ screenshot: { shortcut: '' } })
  return { ...electronShotStatus, message: '已清除截图快捷键' }
}

export function restoreScreenshotShortcut() {
  const acc = savedShotShortcut()
  if (!acc || isKdeDesktop()) return // KDE 由系统 KGlobalAccel 持久加载
  registerElectronShot(acc)
}

function timestampName() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function runSpectacleRegion(outFile) {
  return new Promise((resolve) => {
    const child = execFile('spectacle', ['-r', '-b', '-n', '-o', outFile], { timeout: 120000 }, () => {})
    let exited = false
    child.on('exit', (code) => {
      exited = true
      child.exitCodeValue = code
    })
    const start = Date.now()
    let graceStart = null
    const timer = setInterval(async () => {
      if (Date.now() - start > 90000) {
        clearInterval(timer)
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        resolve(false)
        return
      }
      if (existsSync(outFile)) {
        try {
          const s1 = statSync(outFile).size
          if (s1 > 0) {
            clearInterval(timer)
            await sleep(300)
            resolve(statSync(outFile).size > 0)
            return
          }
        } catch {
          /* still writing */
        }
      }
      if (exited) {
        // 进程退出后再给 4 秒收尾（兼容 Spectacle 单实例把请求转交给已开进程后自身提前退出的情况）
        if (!graceStart) graceStart = Date.now()
        if (Date.now() - graceStart > 4000) {
          clearInterval(timer)
          resolve(false)
        }
      }
    }, 200)
  })
}

/** 把截图作为无边框置顶悬浮窗贴在屏幕最上方；可拖动移动，双击或按 Esc 关闭 */
export function showPinWindow(file) {
  const img = nativeImage.createFromPath(file)
  if (img.isEmpty()) return null
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  const area = display.workArea
  const scale = display.scaleFactor || 1
  const raw = img.getSize()
  let width = Math.max(80, Math.round(raw.width / scale))
  let height = Math.max(60, Math.round(raw.height / scale))
  // 防止截屏区域过大把整张桌面盖住：最大不超过当前屏幕工作区的 85%
  const maxW = Math.round(area.width * 0.85)
  const maxH = Math.round(area.height * 0.85)
  if (width > maxW || height > maxH) {
    const k = Math.min(maxW / width, maxH / height)
    width = Math.round(width * k)
    height = Math.round(height * k)
  }
  let x = cursor.x + 16
  let y = cursor.y + 16
  if (x + width > area.x + area.width - 8) x = Math.max(area.x + 8, area.x + area.width - width - 12)
  if (y + height > area.y + area.height - 8) y = Math.max(area.y + 8, area.y + area.height - height - 12)
  x = Math.max(area.x + 4, Math.min(x, area.x + area.width - width - 4))
  y = Math.max(area.y + 4, Math.min(y, area.y + area.height - height - 4))

  const htmlPath = join(os.tmpdir(), `thinkerkit-pin-${Date.now()}-${Math.floor(Math.random() * 1e5)}.html`)
  const srcUrl = 'file://' + encodeURI(file).replace(/#/g, '%23')
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>贴图</title>
<style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;user-select:none;}
img{display:block;width:100vw;height:100vh;object-fit:contain;transform-origin:0 0;user-select:none;}
</style></head>
<body><img src="${srcUrl}" alt="" title="滚轮缩放；按住 Alt（或 Super）加鼠标左键拖动位置，双击关闭" />
<script>
var scale = 1, tx = 0, ty = 0;
var imgEl = document.querySelector('img');
function applyTransform() {
  imgEl.style.transform = 'translate(' + tx.toFixed(2) + 'px, ' + ty.toFixed(2) + 'px) scale(' + scale.toFixed(4) + ')';
}
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') window.close(); });
document.addEventListener('dblclick', function () { window.close(); });
window.addEventListener('wheel', function (e) {
  e.preventDefault();
  var mx = e.clientX, my = e.clientY;
  var factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
  var next = Math.min(12, Math.max(0.25, scale * factor));
  var realFactor = next / scale;
  tx = mx - (mx - tx) * realFactor;
  ty = my - (my - ty) * realFactor;
  scale = next;
  applyTransform();
}, { passive: false });
</script></body></html>`
  return writeFile(htmlPath, html, 'utf8').then(() => {
    const pin = new BrowserWindow({
      width,
      height,
      x: Math.round(x),
      y: Math.round(y),
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      resizable: true,
      skipTaskbar: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })
    pin.setAlwaysOnTop(true, 'floating')
    pin.loadFile(htmlPath).catch(() => {})
    pinWindows.add(pin)
    pin.on('closed', () => {
      pinWindows.delete(pin)
      rm(htmlPath, { force: true }).catch(() => {})
    })
    pin.showInactive() // 浮在最上方但不抢当前输入焦点
    return pin
  })
}

/** 调用 Spectacle 进入矩形框选；截图后复制图片到剪贴板并浮在屏幕最上方 */
export async function runRegionScreenshot() {
  if (isCapturing) return { ok: false, message: '正在框选截图中' }
  isCapturing = true
  try {
    const dir = join(app.getPath('pictures'), 'Thinkerkit')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `screenshot-${timestampName()}.png`)
    const ok = await runSpectacleRegion(file)
    if (!ok || !existsSync(file)) {
      return { ok: false, cancelled: true, message: '已取消截图' }
    }
    const img = nativeImage.createFromPath(file)
    if (!img.isEmpty()) {
      try {
        if (typeof clipboard.write === 'function' && ClipboardItem) {
          await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })])
        } else {
          throw new Error('clipboard.write unavailable')
        }
      } catch (clipErr) {
        console.warn('[screenshot] Electron 剪贴板写入失败，尝试 wl-copy:', clipErr)
        await new Promise((resolve) => {
          try {
            const p = spawn('wl-copy', ['--type', 'image/png'])
            p.on('error', () => resolve())
            p.on('close', () => resolve())
            p.stdin.end(img.toPNG())
          } catch {
            resolve()
          }
        })
      }
    }
    await showPinWindow(file)
    return { ok: true, path: file, message: '截图已贴到屏幕上方并复制到剪贴板' }
  } catch (err) {
    return { ok: false, message: '截图失败：' + ((err && err.message) || String(err)) }
  } finally {
    isCapturing = false
  }
}
