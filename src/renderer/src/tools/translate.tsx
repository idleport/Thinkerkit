import { useState } from 'react'
import { Languages as LanguagesIcon } from 'lucide-react'

export const meta = {
  id: 'translate',
  name: '翻译',
  icon: 'Languages',
  description: '用大模型把文本翻译成目标语言',
  order: 30
}

const LANGS = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' }
]

export default function TranslateTool() {
  const [text, setText] = useState('')
  const [target, setTarget] = useState('zh-CN')
  const [result, setResult] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function run() {
    if (!text.trim()) {
      setError('请输入要翻译的文本')
      return
    }
    setLoading(true)
    setError('')
    setResult('')
    try {
      const res = await window.api.translate(text, target)
      if (res && res.ok) setResult(res.translation)
      else setError((res && res.error) || '翻译失败')
    } catch (err) {
      setError((err && err.message) || '翻译失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="panel tool">
      <header className="tool-head">
        <h2><LanguagesIcon /> 翻译</h2>
        <span className="muted">用大模型翻译</span>
      </header>
      <p className="muted">粘贴或输入文本，选择目标语言后点「翻译」即可。接口在「设置」里配置。</p>

      <textarea
        className="translate-area"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="在这里输入要翻译的文本…"
        spellCheck={false}
      />

      <div className="form-row">
        <label className="muted">
          译为
          <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
            {LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <button className="btn primary" disabled={loading} onClick={run}>
          {loading ? '翻译中…' : '翻译'}
        </button>
        <button className="btn" disabled={!result} onClick={() => window.api.copyText(result)}>
          复制译文
        </button>
      </div>

      <div className="result-box">
        {error ? (
          <span className="status-bad">{error}</span>
        ) : result ? (
          <span className="result-text">{result}</span>
        ) : (
          <span className="muted">译文会显示在这里。</span>
        )}
      </div>
    </section>
  )
}
