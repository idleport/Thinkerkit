/// <reference types="vite/client" />

// 渲染层全局类型补充

// preload 经 contextBridge 暴露到 window 的 API 类型
interface ThinkerkitApi {
  initialTheme: 'light' | 'dark' | null
  versions: { electron: string; chrome: string; node: string }
  translate: (text: string, targetLang?: string) => Promise<any>
  getSettings: () => Promise<any>
  saveSettings: (patch: Record<string, unknown>) => Promise<any>
  testProvider: (payload: Record<string, unknown>) => Promise<any>
  testProxy: (network: Record<string, unknown>) => Promise<any>
  listModels: (payload: Record<string, unknown>) => Promise<any>
  getShortcut: () => Promise<any>
  registerShortcut: (accelerator: string) => Promise<any>
  clearShortcut: () => Promise<any>
  testShortcut: (accelerator: string) => Promise<any>
  openTranslateWithText: (text: string) => Promise<any>
  getTranslateInit: () => Promise<any>
  closeTranslateWindow: () => Promise<any>
  copyText: (text: string) => Promise<any>
  recognizePinText: () => Promise<any>
  translatePinText: (knownText?: string) => Promise<any>
  exportPinImage: (mode: string, dataUrl: string) => Promise<any>
  getPinCursorPos: () => Promise<{ x: number; y: number }>
  getAppInfo: () => Promise<any>
  openSettings: () => Promise<any>
  getScreenshotShortcut: () => Promise<any>
  registerScreenshotShortcut: (acc: string) => Promise<any>
  clearScreenshotShortcut: () => Promise<any>
  captureScreenshotNow: () => Promise<any>
  getNotes: () => Promise<string>
  saveNotes: (text: string) => Promise<{ ok: boolean; message?: string }>
  getState: () => Promise<{ theme?: string; navCollapsed?: boolean }>
  saveState: (patch: { theme?: string; navCollapsed?: boolean }) => Promise<{ ok: boolean; message?: string }>
  onShortcutStatus: (cb: (payload: unknown) => void) => () => void
  onShortcutCaptured: (cb: (payload: unknown) => void) => () => void
  onOpenSettings: (cb: (payload: unknown) => void) => () => void
  onTranslateInit: (cb: (payload: unknown) => void) => () => void
}

interface Window {
  api: ThinkerkitApi
}
