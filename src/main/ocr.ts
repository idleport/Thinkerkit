import { app, BrowserWindow, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { translate } from './translator'
import { loadConfig } from './config'

const OCR_PYTHON = join(os.homedir(), '.local', 'share', 'uv', 'tools', 'rapidocr', 'bin', 'python')
const MARK = '__THINKERKIT_OCR__'

// 一次性识别：每次启动短生命周期 Python 子进程，跑完打印一行 JSON 后自行退出，无常驻管道/队列状态
const PY_SCRIPT = `
import sys, json
from PIL import Image
from rapidocr import RapidOCR
file_path = sys.argv[1]
try:
    engine = RapidOCR()
    res = engine(file_path)
    txts = list(getattr(res, 'txts', []) or [])
    boxes = getattr(res, 'boxes', None)
    w_img, h_img = Image.open(file_path).size
    items = []
    for i, t in enumerate(txts):
        if boxes is not None and i < len(boxes):
            pts = boxes[i].tolist() if hasattr(boxes[i], 'tolist') else boxes[i]
            xs = [float(p[0]) for p in pts]
            ys = [float(p[1]) for p in pts]
            x0, y0 = min(xs), min(ys)
            bw, bh = max(xs) - x0, max(ys) - y0
        else:
            x0, y0, bw, bh = 0.0, i * 20.0, float(w_img), 18.0
        items.append({'text': str(t), 'x': x0, 'y': y0, 'w': bw, 'h': bh})
    text = chr(10).join(str(t) for t in txts)
    out = {'ok': True, 'text': text, 'items': items, 'imgW': w_img, 'imgH': h_img}
except Exception as e:
    out = {'ok': False, 'error': str(e)}
sys.stdout.write('${MARK}' + json.dumps(out, ensure_ascii=False) + chr(10))
sys.stdout.flush()
`

const runningChildren = new Set<import("node:child_process").ChildProcess>()

app.on('will-quit', () => {
  for (const c of runningChildren) {
    try {
      c.kill('SIGKILL')
    } catch {
      /* ignore */
    }
  }
  runningChildren.clear()
})

export function recognizeImage(file: string): Promise<{ ok: boolean; message?: string; text?: string; items?: unknown[]; imgW?: number; imgH?: number }> {
  return new Promise((resolve) => {
    if (!existsSync(OCR_PYTHON)) {
      resolve({ ok: false, message: '未找到 RapidOCR Python 环境' })
      return
    }
    let child: import("node:child_process").ChildProcess | undefined
    try {
      child = spawn(OCR_PYTHON, ['-u', '-c', PY_SCRIPT, file], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: '/usr/local/bin:/usr/bin:/bin',
          HOME: os.homedir(),
          LANG: 'C.UTF-8',
          LC_ALL: 'C.UTF-8',
          OMP_NUM_THREADS: '4',
          OPENBLAS_NUM_THREADS: '4'
        }
      })
    } catch (err) {
      resolve({ ok: false, message: 'OCR 进程启动失败：' + ((err && err.message) || String(err)) })
      return
    }
    runningChildren.add(child)
    let out = ''
    let errBuf = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      runningChildren.delete(child)
      resolve(result)
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      finish({ ok: false, message: 'OCR 识别超时（30秒）' })
    }, 30000)
    child.stdout.on('data', (d) => {
      out += d.toString('utf8')
      const lines = out.split('\n')
      for (const line of lines) {
        const p = line.indexOf(MARK)
        if (p >= 0) {
          try {
            const data = JSON.parse(line.slice(p + MARK.length).trim())
            finish(data.ok
              ? { ok: true, text: data.text || '', items: data.items || [], imgW: data.imgW || 0, imgH: data.imgH || 0 }
              : { ok: false, message: data.error || '识别失败' })
            try { child.kill('SIGKILL') } catch { /* already exited */ }
            return
          } catch {
            /* partial JSON line, keep collecting */
          }
        }
      }
    })
    child.stderr.on('data', (d) => {
      errBuf = (errBuf + d.toString('utf8')).slice(-1500)
    })
    child.on('error', (err) => {
      finish({ ok: false, message: 'OCR 启动错误：' + (err.message || String(err)) })
    })
    child.on('exit', (code) => {
      // 若 stdout 已解析完成，settled 为 true，此处不会重复返回；异常退出则附带 stderr 末行原因
      if (settled) return
      const errLine = errBuf.split('\n').filter((l) => l.includes('Error') || l.includes('Traceback')).pop() || ''
      finish({ ok: false, message: `OCR 进程退出(code=${code}) ${errLine || errBuf.trim().slice(-200)}`.trim() })
    })
  })
}

export function registerOcrIpc({ getPinFile, writeClipboard }) {
  ipcMain.handle('ocr:recognizePin', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const file = win ? getPinFile(win.webContents.id) : null
    if (!file || !existsSync(file)) return { ok: false, message: '找不到该贴图的图片文件' }
    const r = await recognizeImage(file)
    if (!r.ok) return r
    try {
      await writeClipboard(r.text)
    } catch {
      /* 剪贴板写入失败不阻塞图上文字层展示 */
    }
    return { ok: true, text: r.text, items: r.items || [], imgW: r.imgW || 0, imgH: r.imgH || 0 }
  })

  ipcMain.handle('ocr:translatePin', async (e, knownText) => {
    let text = typeof knownText === 'string' ? knownText : null
    if (text === null) {
      const win = BrowserWindow.fromWebContents(e.sender)
      const file = win ? getPinFile(win.webContents.id) : null
      if (!file || !existsSync(file)) return { ok: false, message: '找不到该贴图的图片文件' }
      const r = await recognizeImage(file)
      if (!r.ok) return r
      text = r.text || ''
    }
    const clean = text.trim()
    if (!clean) return { ok: false, message: '未识别到图片中的文字' }
    const t = loadConfig().translation || {}
    const maxChars = Number(t.maxChars) || 4000
    try {
      const translated = await translate(clean.slice(0, maxChars), t.targetLang || 'zh-CN')
      return { ok: true, translated: String(translated || '') }
    } catch (err) {
      return { ok: false, message: '翻译失败：' + ((err && err.message) || String(err)) }
    }
  })
}
