import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './translate.css'

const LANGS = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' }
]

export default function TranslatePopup() {
  const [text, setText] = useState('')
  const [target, setTarget] = useState('zh-CN')
  const [result, setResult] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [truncated, setTruncated] = useState(false)
  const [auto, setAuto] = useState(false)
  const [previewOnly, setPreviewOnly] = useState(false)

  useEffect(() => {
    let alive = true
    const apply = (p) => {
      if (!alive || !p) return
      setText(p.text || '')
      setTarget(p.targetLang || 'zh-CN')
      setResult('')
      setError('')
      setTruncated(Boolean(p.truncated))
      const preview = Boolean(p.previewOnly)
      setPreviewOnly(preview)
      const isAuto = !preview && p.mode === 'auto'
      setAuto(isAuto)
      if (isAuto && p.text && p.text.trim()) run(p.text, p.targetLang || 'zh-CN')
    }
    if (window.api?.getTranslateInit) {
      window.api.getTranslateInit().then(apply)
    }
    const off = window.api?.onTranslateInit ? window.api.onTranslateInit(apply) : null
    return () => {
      alive = false
      if (typeof off === 'function') off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function run(t = text, tg = target) {
    if (!t || !t.trim()) {
      setError('没有可翻译的文本')
      return
    }
    setLoading(true)
    setError('')
    setResult('')
    try {
      const res = await window.api.translate(t, tg)
      if (res && res.ok) setResult(res.translation)
      else setError((res && res.error) || '翻译失败')
    } catch (err) {
      setError((err && err.message) || '翻译失败')
    } finally {
      setLoading(false)
    }
  }

  async function toggleAuto(checked) {
    setAuto(checked)
    try {
      await window.api.saveSettings({ triggerMode: checked ? 'auto' : 'ask' })
    } catch {
      /* ignore */
    }
    if (checked) run()
  }

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') window.api.closeTranslateWindow()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (previewOnly) {
    return (
      <div className="tp">
        <header className="tp-head">
          <span>选中的文本</span>
          <button className="tp-close" title="关闭" onClick={() => window.api.closeTranslateWindow()}>
            ✕
          </button>
        </header>
        <div className="tp-body">
          <div className="tp-out" style={{ flex: 1, overflow: 'auto' }}>
            {text || <span className="tp-empty">未读取到选中文字（可在其它程序里选中文字后再按快捷键试试）</span>}
          </div>
          {truncated ? <div className="tp-hint">文本过长，已截断显示</div> : null}
        </div>
        <footer className="tp-foot">
          <span className="tp-hint">按 Esc 可关闭</span>
          <div className="tp-actions">
            <button className="tp-btn" disabled={!text} onClick={() => window.api.copyText(text)}>
              复制
            </button>
            <button className="tp-btn primary" onClick={() => window.api.closeTranslateWindow()}>
              关闭
            </button>
          </div>
        </footer>
      </div>
    )
  }

  return (
    <div className="tp">
      <header className="tp-head">
        <span>🈶 翻译</span>
        <button className="tp-close" title="关闭" onClick={() => window.api.closeTranslateWindow()}>
          ✕
        </button>
      </header>

      <div className="tp-body">
        <textarea
          className="tp-src"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="选中文本后按快捷键，或在此粘贴…"
          spellCheck={false}
        />
        {truncated ? <div className="tp-hint">原文过长，已截断后翻译</div> : null}

        <div className="tp-row">
          <label>
            译为
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {LANGS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <button className="tp-btn primary" disabled={loading} onClick={() => run()}>
            {loading ? '翻译中…' : '翻译'}
          </button>
        </div>

        <div className="tp-result">
          {error ? (
            <div className="tp-error">{error}</div>
          ) : result ? (
            <div className="tp-out">{result}</div>
          ) : (
            <div className="tp-empty">{loading ? '……' : '译文会显示在这里'}</div>
          )}
        </div>
      </div>

      <footer className="tp-foot">
        <label className="tp-auto">
          <input type="checkbox" checked={auto} onChange={(e) => toggleAuto(e.target.checked)} />
          以后自动翻译
        </label>
        <div className="tp-actions">
          <button className="tp-btn" disabled={!result} onClick={() => window.api.copyText(result)}>
            复制
          </button>
          <button className="tp-btn" onClick={() => window.api.openSettings()}>
            设置
          </button>
        </div>
      </footer>
    </div>
  )
}

const mountEl = document.getElementById('root')
if (mountEl) {
  createRoot(mountEl).render(<TranslatePopup />)
}
