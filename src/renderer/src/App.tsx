import { Component, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { toolList } from './tools/registry'
import { loadPluginTools, bindActivePlugin, type PluginTool } from './plugins'
import { Home as HomeIcon, Wrench as WrenchIcon, Calculator as CalculatorIcon, StickyNote as StickyNoteIcon, Settings as SettingsIcon, Languages as LanguagesIcon } from 'lucide-react'


const IconMap = {
  Calculator: CalculatorIcon,
  StickyNote: StickyNoteIcon,
  Settings: SettingsIcon,
  Languages: LanguagesIcon,
  Wrench: WrenchIcon,
}

// 单个工具组件崩溃时兜底，避免整个应用白屏
class ToolErrorBoundary extends Component<{ children?: React.ReactNode }> {
  state: { error: unknown } = { error: null }
  constructor(props: { children?: React.ReactNode }) {
    super(props)
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidCatch(error, info) {
    console.error('[tool] 工具渲染出错:', error, info)
  }
  render() {
    if (this.state.error) {
      return (
        <div className="panel error-panel">
          <h2>这个工具出错了</h2>
          <p className="muted">错误信息：{String((this.state.error as { message?: string })?.message || this.state.error)}</p>
          <p className="muted">其他工具仍可正常使用，切换即可。</p>
        </div>
      )
    }
    return this.props.children
  }
}

function Home({ tools, onOpen }) {
  return (
    <div className="panel home">
      <h1>欢迎使用 Thinkerkit</h1>
      <p className="muted">
        这里会收纳你的常用工具。从左侧选择一个开始，或点下面的卡片。
      </p>
      {tools.length === 0 ? (
        <p className="muted">
          还没有任何工具。往 <code>src/renderer/src/tools/</code> 里丢一个 <code>.tsx</code>{' '}
          文件即可自动出现。
        </p>
      ) : (
        <div className="cards">
          {tools.map((t) => {
            const CardIcon = (t.icon ? IconMap[t.icon] : null) || WrenchIcon
            return (
            <button key={t.id} className="card" onClick={() => onOpen(t.id)}>
              <span className="card-icon"><CardIcon /></span>
              <span className="card-title">{t.name}</span>
              {t.description ? <span className="card-desc">{t.description}</span> : null}
            </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function App() {
  const [activeId, setActiveId] = useState('home')
  const [theme, setTheme] = useState('light')
  const [navCollapsed, setNavCollapsed] = useState(false)
  const [stateLoaded, setStateLoaded] = useState(false)
  const [pluginTools, setPluginTools] = useState<PluginTool[]>([])

  // 加载外部插件（~/.local/share/thinkerkit/plugins/），坏插件跳过，不影响内置工具
  useEffect(() => {
    let alive = true
    const reload = () => {
      loadPluginTools().then((list) => {
        if (alive) setPluginTools(list)
      }).catch(() => {})
    }
    reload()
    // 设置页切换插件的启用/禁用后，立即重新加载插件列表
    window.addEventListener('thinkerkit:plugins-changed', reload)
    return () => {
      alive = false
      window.removeEventListener('thinkerkit:plugins-changed', reload)
    }
  }, [])

  const allTools = useMemo(() => {
    const builtinIds = new Set(toolList.map((t) => t.id))
    return [...toolList, ...pluginTools.filter((p) => !builtinIds.has(p.id))].sort(
      (a, b) => (a.order ?? 100) - (b.order ?? 100)
    )
  }, [pluginTools])

  // 从 XDG State（~/.local/state/Thinkerkit/state.json）读取主题与侧栏折叠偏好
  useEffect(() => {
    let alive = true
    if (window.api?.getState) {
      window.api.getState().then((st) => {
        if (!alive) return
        if (st?.theme === 'light' || st?.theme === 'dark') setTheme(st.theme)
        if (typeof st?.navCollapsed === 'boolean') setNavCollapsed(st.navCollapsed)
        setStateLoaded(true)
      }).catch(() => setStateLoaded(true))
    } else {
      setStateLoaded(true)
    }
    return () => { alive = false }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const toggleTheme = () => setTheme((t) => (t === 'light' ? 'dark' : 'light'))

  useEffect(() => {
    if (!stateLoaded || !window.api?.saveState) return
    window.api.saveState({ theme, navCollapsed }).catch(() => {})
  }, [theme, navCollapsed, stateLoaded])

  // 弹窗里点「设置」→ 切到设置工具
  useEffect(() => {
    const off = window.api?.onOpenSettings ? window.api.onOpenSettings(() => setActiveId('settings')) : null
    return () => {
      if (typeof off === 'function') off()
    }
  }, [])

  // 应用内快捷键：窗口聚焦时按 Ctrl/Cmd+Alt+T，若有选中文字则打开翻译弹窗
  useEffect(() => {
    function onKey(e) {
      const mod = (e.ctrlKey || e.metaKey) && e.altKey
      if (mod && (e.key === 't' || e.key === 'T')) {
        const sel = window.getSelection ? String(window.getSelection()) : ''
        if (sel && sel.trim()) {
          e.preventDefault()
          window.api?.openTranslateWithText?.(sel.trim())
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const active = useMemo(
    () => allTools.find((t) => t.id === activeId) || null,
    [activeId, allTools]
  )
  const ActiveComponent = active?.Component

  // 打开插件时，把它的 pluginData 绑定到当前插件的 data/ 目录。
  // 用 useLayoutEffect：在 commit 阶段同步执行，先于插件自身的 useEffect，避免插件拿到空的 pluginData。
  useLayoutEffect(() => {
    bindActivePlugin(active && 'plugin' in active && active.plugin ? active.id : null)
  }, [active])

  return (
    <div className="app">
      <aside className={'sidebar' + (navCollapsed ? ' collapsed' : '')}>
        <div className="brand">
          {!navCollapsed ? (
            <>
              <span className="brand-mark">◆</span>
              <span className="brand-name">Thinkerkit</span>
            </>
          ) : null}
          <button
            className="nav-collapse-btn"
            onClick={() => setNavCollapsed((v) => !v)}
            title={navCollapsed ? '展开左侧导航' : '收起左侧导航'}
            aria-label={navCollapsed ? '展开左侧导航' : '收起左侧导航'}
          >
            {navCollapsed ? '»' : '«'}
          </button>
        </div>
        <nav className="nav">
          <button
            className={'nav-item' + (activeId === 'home' ? ' active' : '')}
            onClick={() => setActiveId('home')}
            title="首页"
          >
            <span className="nav-icon"><HomeIcon /></span>
            <span className="nav-label">首页</span>
          </button>
          {allTools.map((t) => {
            const NavIcon = (t.icon ? IconMap[t.icon] : null) || WrenchIcon
            return (
            <button
              key={t.id}
              className={'nav-item' + (activeId === t.id ? ' active' : '')}
              onClick={() => setActiveId(t.id)}
              title={t.name}
            >
              <span className="nav-icon"><NavIcon /></span>
              <span className="nav-label">{t.name}</span>
            </button>
            )
          })}
        </nav>
        <div className="sidebar-foot">
          <button
            className="theme-toggle"
            onClick={toggleTheme}
            title="切换亮色 / 暗色"
          >
            {navCollapsed ? (theme === 'light' ? '🌙' : '☀️') : theme === 'light' ? '🌙 暗色' : '☀️ 亮色'}
          </button>
        </div>
      </aside>

      <main className="content">
        <ToolErrorBoundary key={activeId}>
          {ActiveComponent ? <ActiveComponent /> : <Home tools={allTools} onOpen={setActiveId} />}
        </ToolErrorBoundary>
      </main>
    </div>
  )
}
