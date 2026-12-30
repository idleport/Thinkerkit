import { clipboard } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

async function tryExec(cmd, args) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: 900, maxBuffer: 2 * 1024 * 1024 })
    return stdout || ''
  } catch {
    return ''
  }
}

/**
 * 读取当前“选中的文字”。
 * Linux 优先用 PRIMARY 主选区（Wayland: wl-paste，X11: xclip），
 * 不模拟 Ctrl+C；失败则退回 Electron 剪贴板的 selection / 普通剪贴板。
 */
export async function readSelectedText(maxChars = 4000) {
  let text = ''

  if (process.platform === 'linux') {
    if (process.env.WAYLAND_DISPLAY) {
      text = await tryExec('wl-paste', ['--primary', '--no-newline'])
    }
    if (!text) {
      text = await tryExec('xclip', ['-o', '-selection', 'primary'])
    }
  }

  if (!text) {
    try {
      const r = (clipboard.selection as { readText?: () => Promise<string> } | undefined) && (clipboard.selection as { readText?: () => Promise<string> }).readText
        ? await clipboard.selection.readText()
        : await clipboard.readText()
      text = typeof r === 'string' ? r : ''
    } catch {
      /* ignore */
    }
  }

  if (!text) {
    try {
      const r = await clipboard.readText()
      text = typeof r === 'string' ? r : ''
    } catch {
      /* ignore */
    }
  }

  text = (text || '').trim()
  let truncated = false
  if (maxChars && text.length > maxChars) {
    text = text.slice(0, maxChars)
    truncated = true
  }
  return { text, truncated }
}
