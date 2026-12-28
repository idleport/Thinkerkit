import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'

let win = null
let pending = null

function positionWindow(w, atCursor) {
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  const area = display.workArea
  const [width, height] = w.getSize()
  let x
  let y
  if (atCursor) {
    x = cursor.x + 12
    y = cursor.y + 12
  } else {
    x = area.x + Math.round((area.width - width) / 2)
    y = area.y + Math.round((area.height - height) / 2)
  }
  x = Math.max(area.x + 4, Math.min(x, area.x + area.width - width - 4))
  y = Math.max(area.y + 4, Math.min(y, area.y + area.height - height - 4))
  w.setPosition(Math.round(x), Math.round(y), false)
}

export function showTranslateWindow(payload) {
  const data = {
    text: payload.text || '',
    targetLang: payload.targetLang || 'zh-CN',
    mode: payload.mode || 'ask',
    truncated: Boolean(payload.truncated),
    previewOnly: Boolean(payload.previewOnly)
  }
  pending = data

  if (win && !win.isDestroyed()) {
    win.webContents.send('translate:init', data)
    positionWindow(win, true)
    win.show()
    win.focus()
    return win
  }

  win = new BrowserWindow({
    width: 440,
    height: 320,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    win.loadURL(`${devUrl}/translate.html`)
  } else {
    win.loadFile(join(__dirname, '../renderer/translate.html'))
  }

  win.once('ready-to-show', () => {
    positionWindow(win, true)
    win.show()
    win.focus()
  })
  win.on('closed', () => {
    win = null
  })
  return win
}

export function getTranslateInit() {
  return pending
}

export function closeTranslateWindow() {
  if (win && !win.isDestroyed()) win.close()
}
