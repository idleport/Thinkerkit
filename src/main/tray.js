import { Tray, Menu, nativeImage, app } from 'electron'

const ICON_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAY0lEQVR42mNgwANEdiz7Tw3MQAqglqVkOYbWluN1BL0sx+oIeluO4YiR7YCBshzuiFEH4JOkFhh1wNB1AKkOo1suGHXAqANGHTDqgOHlgNE24aBwwIB3TAZF12xQdE4HonsOANVj3+q2uTrNAAAAAElFTkSuQmCC'

let tray = null

export function getAppIcon() {
  return nativeImage.createFromDataURL(ICON_DATA_URL)
}


/** 创建或刷新系统托盘；图标内嵌 dataURL，避免打包/开发路径差异导致找不到图标 */
export function ensureTray({ onShow, onOpenSettings, onQuit }) {
  if (!tray) {
    tray = new Tray(nativeImage.createFromDataURL(ICON_DATA_URL))
    tray.setToolTip('Thinkerkit')
    tray.on('click', () => onShow())
  }
  const menu = Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => onShow() },
    { label: '打开设置', click: () => onOpenSettings() },
    { type: 'separator' },
    { label: '退出程序', click: () => onQuit() }
  ])
  tray.setContextMenu(menu)
  return tray
}

export function destroyTray() {
  if (tray) {
    try {
      tray.destroy()
    } catch {
      /* ignore */
    }
    tray = null
  }
}

export function disposeTrayOnQuit() {
  app.on('before-quit', destroyTray)
}
