import { useEffect, useState } from 'react'
import { StickyNote as StickyNoteIcon } from 'lucide-react'

export const meta = {
  id: 'notes',
  name: '便签',
  icon: 'StickyNote',
  description: '随手记，内容自动保存在本机',
  order: 10
}

export default function NotesTool() {
  const [text, setText] = useState('')

  useEffect(() => {
    let alive = true
    if (window.api?.getNotes) {
      window.api.getNotes().then((v) => {
        if (alive) setText(v || '')
      }).catch(() => {})
    }
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (!window.api?.saveNotes) return
    window.api.saveNotes(text).catch((error) => {
      console.error('[notes] 保存失败:', error)
    })
  }, [text])

  return (
    <section className="panel tool">
      <header className="tool-head">
        <h2><StickyNoteIcon /> 便签</h2>
        <span className="muted">{text.length} 字</span>
      </header>
      <p className="muted">内容会自动保存在本机（~/.local/share/thinkerkit/notes/notes.md），关闭应用再打开仍在。</p>
      <textarea
        className="notes-area"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="在这里写点什么…"
        spellCheck={false}
      />
    </section>
  )
}
