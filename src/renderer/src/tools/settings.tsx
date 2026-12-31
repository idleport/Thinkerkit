import { useEffect, useState } from 'react'
import { Settings as SettingsIcon } from 'lucide-react'

export const meta = {
  id: 'settings',
  name: '设置',
  icon: 'Settings',
  description: '翻译接口、目标语言与快捷键设置',
  order: 900
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'])
const KEY_NAME_MAP = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Esc',
  Delete: 'Delete',
  Enter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace'
}

// 把浏览器键盘事件转成 Electron accelerator（如 CommandOrControl+Alt+T）
function eventToAccelerator(e) {
  if (MODIFIER_KEYS.has(e.key)) return null
  const parts = []
  if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  const key = KEY_NAME_MAP[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key)
  parts.push(key)
  return parts.join('+')
}

const LANGS = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' }
]

// 风格预设。prompt 会作为「附加要求」拼在固定基础提示词之后。
const STYLE_PRESETS = [
  {
    id: 'default',
    label: '通用（准确自然）',
    prompt:
      'Translate accurately and naturally, keeping the tone of the original. ' +
      'Keep technical terms, product names, code and URLs unchanged.'
  },
  {
    id: 'literal',
    label: '直译（贴近原文）',
    prompt:
      'Translate literally and faithfully, staying as close to the original wording and sentence structure as possible.'
  },
  {
    id: 'fluent',
    label: '意译（地道流畅）',
    prompt:
      'Translate freely for maximum fluency and natural expression in the target language, even if it means restructuring sentences.'
  },
  {
    id: 'tech',
    label: '技术文档',
    prompt:
      'This is technical documentation. Use standard terminology in the target language, ' +
      'keep code blocks, identifiers and command-line examples unchanged, and keep Markdown formatting.'
  },
  {
    id: 'literary',
    label: '文学（保留修辞）',
    prompt: 'This is literary text. Preserve the style, imagery, rhythm and emotional tone of the original.'
  },
  { id: 'none', label: '不附加要求', prompt: '' }
]

export default function SettingsTool() {
  const [s, setS] = useState(null)
  const [msg, setMsg] = useState('')
  const [tab, setTab] = useState('providers') // providers | shortcut | translate | proxy
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [proxyTesting, setProxyTesting] = useState(false)
  const [proxyMsg, setProxyMsg] = useState('')
  const [models, setModels] = useState([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [modelErr, setModelErr] = useState('')
  const [modelFilter, setModelFilter] = useState('')
  // 多接口
  const [providers, setProviders] = useState([])
  const [curIdx, setCurIdx] = useState(0)
  const [pKeys, setPKeys] = useState({}) // providerId -> 新填的明文 Key
  const [testMsgs, setTestMsgs] = useState({}) // providerId -> 测试结果
  // 快捷键
  const [shortcutMsg, setShortcutMsg] = useState('')
  // 待添加的接口类型（所有 hook 必须放在下方 if (!s) 提前 return 之前）
  const [addKind, setAddKind] = useState('openai')
  // 截图快捷键
  const [shotAcc, setShotAcc] = useState('')
  const [shotStatus, setShotStatus] = useState({ ok: false, msg: '' })
  const [shotBusy, setShotBusy] = useState(false)
  // 插件
  const [plugins, setPlugins] = useState([])
  const [pluginMsg, setPluginMsg] = useState('')
  const [pluginBusy, setPluginBusy] = useState(false)

  useEffect(() => {
    let alive = true
    window.api.getSettings().then((v) => {
      if (!alive) return
      setS(v)
      setProviders(v.providers || [])
      setCurIdx(v.currentIndex || 0)
    })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    if (window.api?.getScreenshotShortcut) {
      window.api.getScreenshotShortcut().then((info) => {
        if (!alive || !info) return
        setShotAcc(info.ok ? info.accelerator : info.savedShortcut || '')
        setShotStatus({ ok: Boolean(info.ok), msg: info.ok ? '截图快捷键已生效' : '' })
      }).catch(() => {})
    }
    return () => { alive = false }
  }, [])

  // 切到「插件」分类时读取插件列表（含启用状态）
  useEffect(() => {
    if (tab !== 'plugins') return
    let alive = true
    window.api.getPlugins().then((list) => {
      if (alive) setPlugins(list || [])
    }).catch(() => {})
    return () => { alive = false }
  }, [tab])

  if (!s) {
    return (
      <section className="panel tool">
        <p className="muted">加载中…</p>
      </section>
    )
  }

  async function refreshPlugins() {
    try {
      const list = await window.api.getPlugins()
      setPlugins(list || [])
      window.dispatchEvent(new CustomEvent('thinkerkit:plugins-changed'))
    } catch {
      /* ignore */
    }
  }

  // 选择本地插件目录并安装
  async function installPlugin() {
    setPluginBusy(true)
    setPluginMsg('')
    try {
      const r = await window.api.installPlugin()
      if (!r || !r.ok) {
        if (!(r && r.cancelled)) setPluginMsg('安装失败：' + ((r && r.message) || '未知错误'))
        return
      }
      await refreshPlugins()
      setPluginMsg(`已安装「${r.name || r.id}」`)
    } catch (err) {
      setPluginMsg('安装失败：' + String((err && err.message) || err))
    } finally {
      setPluginBusy(false)
    }
  }

  // 卸载插件（主进程会弹确认框，确认后删除插件目录）
  async function uninstallPlugin(pl) {
    setPluginMsg('')
    try {
      const r = await window.api.uninstallPlugin(pl.id)
      if (!r || !r.ok) {
        if (!(r && r.cancelled)) setPluginMsg('卸载失败：' + ((r && r.message) || '未知错误'))
        return
      }
      await refreshPlugins()
      setPluginMsg(`已卸载「${pl.name}」`)
    } catch (err) {
      setPluginMsg('卸载失败：' + String((err && err.message) || err))
    }
  }

  // 切换某个插件的启用/禁用：写入 state.json 的 disabledPlugins，并通知 App 立即刷新
  async function togglePlugin(pl) {
    const disabled = new Set(plugins.filter((x) => x.enabled === false).map((x) => x.id))
    const nextEnabled = pl.enabled === false // 当前禁用 → 点击后启用
    if (nextEnabled) disabled.delete(pl.id)
    else disabled.add(pl.id)
    setPluginMsg('')
    try {
      const r = await window.api.saveState({ disabledPlugins: Array.from(disabled) })
      if (!r || !r.ok) {
        setPluginMsg('保存失败：' + (r?.message || '未知错误'))
        return
      }
      setPlugins((prev) => prev.map((x) => (x.id === pl.id ? { ...x, enabled: nextEnabled } : x)))
      window.dispatchEvent(new CustomEvent('thinkerkit:plugins-changed'))
      setPluginMsg(nextEnabled ? `已启用「${pl.name}」` : `已禁用「${pl.name}」`)
    } catch (err) {
      setPluginMsg('保存失败：' + String((err && err.message) || err))
    }
  }

  function change(key, value) {
    setS((prev) => ({ ...prev, [key]: value }))
  }

  function changeNet(key, value) {
    setS((prev) => ({ ...prev, network: { ...(prev.network || {}), [key]: value } }))
  }

  // 当前附加要求命中哪个预设（自定义则返回 custom）
  const matchedStyle = STYLE_PRESETS.find((p) => p.prompt === (s?.stylePrompt || ''))

  function onStylePreset(id) {
    const pre = STYLE_PRESETS.find((p) => p.id === id)
    if (pre) change('stylePrompt', pre.prompt)
  }

  // ---- 多接口 ----
  function updateProvider(idx, patch) {
    setProviders((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)))
  }

  function updateProviderProxy(idx, key, value) {
    setProviders((prev) => prev.map((p, i) => (i === idx ? { ...p, [key]: value } : p)))
  }

  const PROVIDER_KIND_LABELS = {
    openai: '大模型',
    deepl: 'DeepL API',
    mymemory: '免 Key'
  }

  function addProvider(kind = 'openai') {
    const stamp = Date.now()
    const preset =
      kind === 'deepl'
        ? { id: `deepl-${stamp}`, kind: 'deepl', name: 'DeepL 翻译', baseURL: 'https://api-free.deepl.com', model: '', email: '' }
        : kind === 'mymemory'
          ? { id: `mymemory-${stamp}`, kind: 'mymemory', name: 'MyMemory（免 Key）', baseURL: 'https://api.mymemory.translated.net', model: '', email: '' }
          : { id: `custom-${stamp}`, kind: 'openai', name: '新接口', baseURL: '', model: '', email: '' }
    setProviders((prev) => [
      ...prev,
      {
        ...preset,
        hasApiKey: false,
        proxyMode: 'direct',
        proxyProtocol: 'http',
        proxyHost: '127.0.0.1',
        proxyPort: '17000',
        proxyBypass: 'localhost,127.0.0.1'
      }
    ])
  }

  function removeProvider(idx) {
    if (providers.length <= 1) return
    setProviders((prev) => prev.filter((_, i) => i !== idx))
    if (idx < curIdx) setCurIdx((c) => c - 1)
    else if (idx === curIdx) setCurIdx(0)
  }

  async function save(targetIdx = null) {
    setSaving(true)
    setMsg('')
    try {
      const effectiveIdx = Number.isInteger(targetIdx) ? targetIdx : curIdx
      if (Number.isInteger(targetIdx)) setCurIdx(effectiveIdx)
      const patch = {
        currentIndex: effectiveIdx,
        providers: providers.map((p) => ({
          id: p.id,
          kind: p.kind || 'openai',
          name: p.name,
          baseURL: p.baseURL,
          model: p.model,
          email: p.email || '',
          proxyMode: p.proxyMode,
          proxyProtocol: p.proxyProtocol,
          proxyHost: p.proxyHost,
          proxyPort: p.proxyPort,
          proxyBypass: p.proxyBypass,
          apiKey: pKeys[p.id] !== undefined ? pKeys[p.id] : undefined
        })),
        targetLang: s.targetLang,
        triggerMode: s.triggerMode,
        shortcut: s.shortcut,
        popupAtCursor: s.popupAtCursor,
        popupWidth: Number(s.popupWidth) || 520,
        popupHeight: Number(s.popupHeight) || 360,
        maxChars: Number(s.maxChars) || 4000,
        stylePrompt: s.stylePrompt || '',
        useSystemTitleBar: !s.ui || s.ui.useSystemTitleBar !== false,
        closeToTray: Boolean(s.ui && s.ui.closeToTray),
        showOnStartup: !s.ui || s.ui.showOnStartup !== false
      }
      const ns = await window.api.saveSettings(patch)
      setS(ns)
      setProviders(ns.providers || [])
      setCurIdx(ns.currentIndex || 0)
      setPKeys({})
      setMsg(Number.isInteger(targetIdx) ? `已切换为「${ns.providers?.[effectiveIdx]?.name || ''}」并保存生效` : '已保存')
    } catch (err) {
      setMsg('保存失败：' + ((err && err.message) || err))
    } finally {
      setSaving(false)
    }
  }

  function buildProviderTestPayload(p) {
    if (!p) return null
    return {
      provider: {
        id: p.id,
        kind: p.kind || 'openai',
        name: p.name,
        baseURL: p.baseURL,
        model: p.model,
        email: p.email || '',
        proxyMode: p.proxyMode,
        proxyProtocol: p.proxyProtocol,
        proxyHost: p.proxyHost,
        proxyPort: p.proxyPort,
        proxyBypass: p.proxyBypass,
        apiKey: pKeys[p.id] !== undefined ? pKeys[p.id] : undefined
      }
    }
  }

  async function test() {
    setTesting(true)
    setMsg('')
    try {
      const payload = buildProviderTestPayload(providers[curIdx]) || { providerIndex: curIdx }
      const r = await window.api.testProvider(payload)
      setMsg(r.message)
    } catch (err) {
      setMsg('测试失败：' + ((err && err.message) || err))
    } finally {
      setTesting(false)
    }
  }

  async function testProviderAt(idx) {
    setTestMsgs((prev) => ({ ...prev, [idx]: { ok: null, text: '测试中…' } }))
    try {
      const payload = buildProviderTestPayload(providers[idx]) || { providerIndex: idx }
      const r = await window.api.testProvider(payload)
      setTestMsgs((prev) => ({ ...prev, [idx]: { ok: Boolean(r.ok), text: r.message } }))
    } catch (err) {
      setTestMsgs((prev) => ({ ...prev, [idx]: { ok: false, text: '失败：' + ((err && err.message) || err) } }))
    }
  }

  async function testProxy() {
    setProxyTesting(true)
    setProxyMsg('')
    try {
      const r = await window.api.testProxy({ ...(s.network || {}) })
      setProxyMsg(r.message)
    } catch (err) {
      setProxyMsg('测试失败：' + ((err && err.message) || err))
    } finally {
      setProxyTesting(false)
    }
  }

  async function fetchModels(idx = curIdx) {
    setLoadingModels(true)
    setModelErr('')
    try {
      const prov = providers[idx]
      const r = await window.api.listModels({
        providerIndex: idx,
        baseURL: prov?.baseURL,
        apiKey: pKeys[prov?.id] || undefined,
        network: {
          proxyMode: prov?.proxyMode,
          proxyProtocol: prov?.proxyProtocol,
          proxyHost: prov?.proxyHost,
          proxyPort: prov?.proxyPort,
          proxyBypass: prov?.proxyBypass
        }
      })
      if (r && r.ok) {
        setModels(r.models || [])
        if (!r.models || r.models.length === 0) setModelErr('该接口未返回任何模型')
      } else {
        setModelErr((r && r.error) || '拉取失败')
      }
    } catch (err) {
      setModelErr('拉取失败：' + ((err && err.message) || err))
    } finally {
      setLoadingModels(false)
    }
  }

  // ---- 快捷键注册 / 清除 / 测试 ----
  function onShortcutKeyDown(e) {
    e.preventDefault()
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      change('shortcut', '')
      return
    }
    const acc = eventToAccelerator(e)
    if (acc) change('shortcut', acc)
  }

  async function registerShortcut() {
    setShortcutMsg('')
    try {
      const r = await window.api.registerShortcut(s.shortcut)
      setShortcutMsg(r.message || '')
      setS((prev) => ({
        ...prev,
        shortcut: r.accelerator || '',
        shortcutStatus: { ok: r.ok, accelerator: r.accelerator, reason: r.reason }
      }))
    } catch (err) {
      setShortcutMsg('注册失败：' + ((err && err.message) || err))
    }
  }

  async function clearShortcut() {
    setShortcutMsg('')
    try {
      const r = await window.api.clearShortcut()
      change('shortcut', '')
      setShortcutMsg(r.message || '已清除快捷键')
      setS((prev) => ({
        ...prev,
        shortcut: '',
        shortcutStatus: { ok: false, accelerator: '', reason: r.reason || '已清除快捷键' }
      }))
    } catch (err) {
      setShortcutMsg('清除失败：' + ((err && err.message) || err))
    }
  }

  async function testShortcut() {
    setShortcutMsg('')
    try {
      const r = await window.api.testShortcut(s.shortcut)
      setShortcutMsg(r.message)
    } catch (err) {
      setShortcutMsg('测试失败：' + ((err && err.message) || err))
    }
  }

  function onShotKeyDown(e) {
    e.preventDefault()
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      setShotAcc('')
      return
    }
    const acc = eventToAccelerator(e)
    if (acc) setShotAcc(acc)
  }

  async function registerShot() {
    try {
      const r = await window.api.registerScreenshotShortcut(shotAcc)
      if (r.ok && r.accelerator) setShotAcc(r.accelerator)
      setShotStatus({ ok: Boolean(r.ok), msg: r.message || r.reason || '' })
    } catch (err) {
      setShotStatus({ ok: false, msg: '注册失败：' + ((err && err.message) || err) })
    }
  }

  async function clearShot() {
    try {
      const r = await window.api.clearScreenshotShortcut()
      setShotAcc('')
      setShotStatus({ ok: false, msg: r.message || '已清除截图快捷键' })
    } catch (err) {
      setShotStatus({ ok: false, msg: '清除失败：' + ((err && err.message) || err) })
    }
  }

  async function captureShotNow() {
    setShotBusy(true)
    setShotStatus((prev) => ({ ...prev, msg: '请拖动鼠标框选区域，按 Esc 取消…' }))
    try {
      const r = await window.api.captureScreenshotNow()
      setShotStatus((prev) => ({ ok: prev.ok, msg: r.message || '' }))
    } catch (err) {
      setShotStatus((prev) => ({ ok: prev.ok, msg: '截图失败：' + ((err && err.message) || err) }))
    } finally {
      setShotBusy(false)
    }
  }

  const status = s.shortcutStatus || {}
  const info = s.info || {}

  return (
    <section className="panel tool">
      <header className="tool-head">
        <h2><SettingsIcon /> 设置</h2>
        <span className="muted">点左侧分类切换；改完任意分类点底部「保存」统一生效</span>
      </header>

      <div className="settings-layout">
      <nav className="settings-tabs">
        {[
          { id: 'providers', label: '接口配置' },
          { id: 'shortcut', label: '快捷键' },
          { id: 'screenshot', label: '截图' },
          { id: 'translate', label: '翻译与提示词' },
          { id: 'proxy', label: '网络代理' },
          { id: 'ui', label: '界面外观' },
          { id: 'plugins', label: '插件' }
        ].map((t) => (
          <button
            key={t.id}
            className={'settings-tab' + (tab === t.id ? ' active' : '')}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="settings-body">
      {tab === 'providers' ? (
      <div className="providers-block">
        <div className="section-row">
          <h3 className="section-title">翻译接口（多种方式可并存）</h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              value={addKind}
              onChange={(e) => setAddKind(e.target.value)}
              style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--input-bg)', color: 'var(--text)', fontSize: 13 }}
              title="选择要新增的翻译方式"
            >
              <option value="openai">大模型兼容接口</option>
              <option value="deepl">DeepL 官方 API（免费 50 万字/月）</option>
              <option value="mymemory">MyMemory（官方免 Key）</option>
            </select>
            <button className="btn small primary" onClick={() => addProvider(addKind)}>
              + 添加接口
            </button>
          </div>
        </div>
        <p className="muted">
          支持三种翻译方式并存：大模型、DeepL 官方机器翻译、MyMemory 免 Key 接口。直接点卡片上的<b>「使用」</b>即可立即切换并保存；也可以点卡片选中后再点底部保存。
        </p>
        {msg ? <p className={msg.includes('失败') ? 'status-bad' : 'status-ok'} style={{ margin: '4px 0' }}>{msg}</p> : null}

        {providers.map((p, idx) => (
          <div
            key={p.id + idx}
            className={'provider-card' + (idx === curIdx ? ' active' : '')}
            onClick={() => setCurIdx(idx)}
          >
            <div className="provider-card-head">
              <div className="provider-card-title">
                <input
                  className="provider-name"
                  value={p.name}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updateProvider(idx, { name: e.target.value })}
                  placeholder="接口名称"
                />
                <span className="tag">{PROVIDER_KIND_LABELS[p.kind || 'openai'] || '大模型'}</span>
                {(p.kind || 'openai') !== 'mymemory' ? (
                  p.hasApiKey ? <span className="tag ok">已配 Key</span> : <span className="tag">未配 Key</span>
                ) : (
                  <span className="tag ok">无需 Key</span>
                )}
                {idx === curIdx ? <span className="tag cur">当前</span> : null}
              </div>
              <div className="provider-card-actions">
                <button
                  className={'btn small' + (idx === curIdx ? '' : ' primary')}
                  disabled={idx === curIdx || saving}
                  onClick={(e) => {
                    e.stopPropagation()
                    save(idx)
                  }}
                  title={idx === curIdx ? '当前正在使用这个接口' : '立即切换为当前生效接口并保存'}
                >
                  使用
                </button>
                <button
                  className="btn small"
                  onClick={(e) => {
                    e.stopPropagation()
                    testProviderAt(idx)
                  }}
                >
                  测试
                </button>
                <button
                  className="btn small danger"
                  disabled={providers.length <= 1}
                  onClick={(e) => {
                    e.stopPropagation()
                    removeProvider(idx)
                  }}
                >
                  删除
                </button>
              </div>
            </div>

            <div className="form">
              {(p.kind || 'openai') === 'openai' ? (
                <>
                  <label>接口地址 baseURL</label>
                  <input
                    type="text"
                    value={p.baseURL || ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateProvider(idx, { baseURL: e.target.value })}
                    placeholder="https://api.groq.com/openai/v1"
                  />

                  <label>模型 model</label>
                  <div className="model-row">
                    <input
                      type="text"
                      value={p.model || ''}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateProvider(idx, { model: e.target.value })}
                      placeholder="llama-3.3-70b-versatile"
                    />
                    <button
                      className="btn"
                      disabled={loadingModels}
                      onClick={(e) => {
                        e.stopPropagation()
                        fetchModels(idx)
                      }}
                    >
                      {loadingModels ? '拉取中…' : '拉取模型'}
                    </button>
                  </div>

                  {modelErr ? <div className="wide status-bad">{modelErr}</div> : null}

                  {models.length > 0 ? (
                    <div className="wide model-list">
                      <div className="model-list-head">
                        <span className="muted">共 {models.length} 个模型，点击选择</span>
                        <input
                          className="model-filter"
                          type="text"
                          value={modelFilter}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setModelFilter(e.target.value)}
                          placeholder="筛选…"
                        />
                      </div>
                      <div className="model-options">
                        {models
                          .filter((m) => {
                            const q = modelFilter.trim().toLowerCase()
                            if (!q) return true
                            return (m.id + ' ' + m.name + ' ' + (m.ownedBy || ''))
                              .toLowerCase()
                              .includes(q)
                          })
                          .map((m) => (
                            <button
                              key={m.id}
                              className={'model-item' + (m.id === p.model ? ' active' : '')}
                              onClick={(e) => {
                                e.stopPropagation()
                                updateProvider(idx, { model: m.id })
                              }}
                              title={m.description || m.id}
                            >
                              <span className="model-id">{m.id}</span>
                              {m.contextLength || m.ownedBy ? (
                                <span className="model-meta">
                                  {m.contextLength ? `${m.contextLength} ctx` : ''}
                                  {m.ownedBy ? `${m.contextLength ? ' · ' : ''}${m.ownedBy}` : ''}
                                </span>
                              ) : null}
                            </button>
                          ))}
                      </div>
                    </div>
                  ) : null}

                  <label>API Key</label>
                  <input
                    type="password"
                    value={pKeys[p.id] ?? ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setPKeys((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    placeholder={p.hasApiKey ? '已配置（留空则不修改）' : '粘贴该接口的 API Key'}
                  />
                </>
              ) : p.kind === 'deepl' ? (
                <>
                  <label>DeepL 版本</label>
                  <select
                    value={p.baseURL && p.baseURL.includes('api-free') ? 'free' : p.baseURL && p.baseURL.includes('api.deepl.com') ? 'pro' : 'free'}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      updateProvider(idx, {
                        baseURL: e.target.value === 'pro' ? 'https://api.deepl.com' : 'https://api-free.deepl.com'
                      })
                    }
                  >
                    <option value="free">API Free（免费版，每月 50 万字符免费）</option>
                    <option value="pro">API Pro（付费专业版）</option>
                  </select>

                  <label>DeepL API Key</label>
                  <input
                    type="password"
                    value={pKeys[p.id] ?? ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setPKeys((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    placeholder={p.hasApiKey ? '已配置（留空则不修改）' : '粘贴你的 DeepL API Key'}
                  />
                  <div className="wide hint">
                    走 DeepL 官方机器翻译接口（{p.baseURL || 'https://api-free.deepl.com'}/v2/translate），只收 Key，不需要模型名；「翻译与提示词」页里的风格提示词对 DeepL 不生效。海外访问不通时可在下方单独给它配代理，改完点底部「保存」并点卡片上的「测试」验证。
                  </div>
                </>
              ) : (
                <>
                  <label>接口地址</label>
                  <input
                    type="text"
                    value={p.baseURL || ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateProvider(idx, { baseURL: e.target.value })}
                    placeholder="https://api.mymemory.translated.net"
                  />

                  <label>联系邮箱（可选）</label>
                  <input
                    type="text"
                    value={p.email || ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateProvider(idx, { email: e.target.value })}
                    placeholder="不填也能免 Key 用；填自己的邮箱可提升每日免费额度"
                  />
                  <div className="wide hint">
                    走 MyMemory 官方翻译接口，<b>不需要 API Key</b>。免费额度：不填邮箱 5000 字符/天，填邮箱 50000 字符/天（按网络出口 IP 计算，共享网络下可能被别人先用完）。单次最多 500 字节（约 150 个汉字），超长会自动截断；风格提示词不生效。改完点底部「保存」并点「测试」验证。
                  </div>
                </>
              )}

              <label>该接口的代理</label>
              <select
                value={p.proxyMode || 'direct'}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => updateProviderProxy(idx, 'proxyMode', e.target.value)}
              >
                <option value="direct">不使用代理（直连）</option>
                <option value="system">跟随系统代理</option>
                <option value="manual">手动设置</option>
              </select>

              {p.proxyMode === 'manual' ? (
                <>
                  <label>协议</label>
                  <select
                    value={p.proxyProtocol || 'http'}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateProviderProxy(idx, 'proxyProtocol', e.target.value)}
                  >
                    <option value="http">HTTP</option>
                    <option value="https">HTTPS</option>
                    <option value="socks5">SOCKS5</option>
                  </select>

                  <label>主机</label>
                  <input
                    type="text"
                    value={p.proxyHost || ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateProviderProxy(idx, 'proxyHost', e.target.value)}
                    placeholder="127.0.0.1"
                  />

                  <label>端口</label>
                  <input
                    type="text"
                    value={p.proxyPort || ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateProviderProxy(idx, 'proxyPort', e.target.value)}
                    placeholder="17000"
                  />

                  <label>绕过地址</label>
                  <input
                    type="text"
                    value={p.proxyBypass || ''}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateProviderProxy(idx, 'proxyBypass', e.target.value)}
                    placeholder="localhost,127.0.0.1"
                  />
                </>
              ) : null}

              {testMsgs[idx] ? (
                <div className={testMsgs[idx].ok === null ? 'wide hint' : testMsgs[idx].ok ? 'wide status-ok' : 'wide status-bad'}>
                  {testMsgs[idx].text}
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      ) : null}

      {tab === 'shortcut' ? (
      <div>
        <p className="muted">
          下面设置的是「选中文字后按一下就弹出小窗」的全局快捷键，<b>注册后立即生效</b>，不用点页面底部的「保存」。
        </p>
        <div className="form">
          <label>全局快捷键</label>
          <div className="shortcut-row">
            <input
              type="text"
              value={s.shortcut || ''}
              onChange={(e) => change('shortcut', e.target.value)}
              onKeyDown={onShortcutKeyDown}
              placeholder="点这里，然后直接按键盘（如 Ctrl+Alt+Q）"
              title="点击输入框后直接按下想要的快捷键即可填入"
            />
            <button className="btn primary" onClick={registerShortcut}>
              注册
            </button>
            <button className="btn danger" disabled={!s.shortcut} onClick={clearShortcut}>
              清除快捷键
            </button>
            <button className="btn" onClick={testShortcut}>
              测试
            </button>
          </div>
        </div>

        <div className="shortcut-guide">
          <div className="guide-step">
            <span className="guide-num">1</span>
            <span><b>点上面的输入框</b>，然后直接在键盘上按下想要的组合键（比如 Ctrl+Alt+Q）。按下去会自动填进框里，不用打字。</span>
          </div>
          <div className="guide-step">
            <span className="guide-num">2</span>
            <span><b>点绿色「注册」按钮</b>。下方显示「已生效」就绑好了（KDE 下会直接写进系统快捷键）。</span>
          </div>
          <div className="guide-step">
            <span className="guide-num">3</span>
            <span>去任意软件<b>选中一段文字，再按一下刚才那个键</b>，就会弹出小窗显示你选的文字。</span>
          </div>
          <p className="hint">
            「清除快捷键」= 取消这个组合键绑定；「测试」= 不用按键盘，直接试着弹出一次小窗（按 Esc 可关小窗）。
          </p>
        </div>

        <div className="form">
          <div className="wide hint">翻译方式选好后需点最底部「保存设置」生效（弹窗底部的「以后自动翻译」勾选框也可随时切换手动/自动）。</div>
        {shortcutMsg ? (
            <div className={`wide ${status.ok ? 'status-ok' : 'status-bad'}`}>{shortcutMsg}</div>
          ) : null}
          <label>翻译方式</label>
          <select value={s.triggerMode === 'auto' ? 'auto' : 'ask'} onChange={(e) => change('triggerMode', e.target.value)}>
            <option value="ask">手动翻译（弹出窗口后，点「翻译」按钮才出译文）</option>
            <option value="auto">自动翻译（按快捷键后窗口直接显示译文）</option>
          </select>

          <label>弹窗位置</label>
          <label className="check">
            <input
              type="checkbox"
              checked={Boolean(s.popupAtCursor)}
              onChange={(e) => change('popupAtCursor', e.target.checked)}
            />
            跟随鼠标光标
          </label>

          <label>弹窗宽度</label>
          <input
            type="number"
            value={s.popupWidth ?? 520}
            onChange={(e) => change('popupWidth', e.target.value)}
            min="320"
            max="1600"
          />

          <label>弹窗高度</label>
          <input
            type="number"
            value={s.popupHeight ?? 360}
            onChange={(e) => change('popupHeight', e.target.value)}
            min="240"
            max="1200"
          />
          <div className="wide hint">改完点最底部「保存设置」生效，单位是像素。</div>
        </div>
      </div>
      ) : null}

      {tab === 'screenshot' ? (
      <div>
        <p className="muted">点「立即截图」马上框选一次；也可以注册全局快捷键，在任意界面按下快捷键后直接拖选区域。截图会自动复制到剪贴板并保存到图片目录下的 Thinkerkit 文件夹。</p>
        <div className="form">
          <label>截图快捷键</label>
          <div className="shortcut-row">
            <input
              type="text"
              value={shotAcc}
              onChange={(e) => setShotAcc(e.target.value)}
              onKeyDown={onShotKeyDown}
              placeholder="点这里，然后直接按组合键（如 Ctrl+Alt+A）"
            />
            <button className="btn primary" onClick={registerShot}>
              注册
            </button>
            <button className="btn danger" disabled={!shotAcc} onClick={clearShot}>
              清除
            </button>
          </div>
          <label>手动触发</label>
          <div>
            <button className="btn primary" disabled={shotBusy} onClick={captureShotNow}>
              {shotBusy ? '框选中…' : '立即截图'}
            </button>
          </div>
          {shotStatus.msg ? (
            <div className={`wide ${shotStatus.ok ? 'status-ok' : 'hint'}`}>{shotStatus.msg}</div>
          ) : null}
        </div>
      </div>
      ) : null}

      {tab === 'translate' ? (
      <div>
        <div className="form">
          <label>目标语言</label>
          <select value={s.targetLang} onChange={(e) => change('targetLang', e.target.value)}>
            {LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>

          <label>最大字符数</label>
          <input
            type="number"
            value={s.maxChars}
            onChange={(e) => change('maxChars', e.target.value)}
            min="200"
            max="20000"
          />
        </div>

      <div className="prompt-block">
        <h3 className="section-title">翻译提示词</h3>
        <p className="muted">
          这里的提示词<b>只对「大模型接口」生效</b>（DeepL、MyMemory 等机器翻译 API 不接收提示词）。基础要求始终生效，下面是你的「附加要求」。
        </p>
        <div className="form">
          <label>风格预设</label>
          <select value={matchedStyle ? matchedStyle.id : 'custom'} onChange={(e) => onStylePreset(e.target.value)}>
            {STYLE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="custom">自定义</option>
          </select>

          <label>附加要求</label>
          <textarea
            className="prompt-area"
            value={s.stylePrompt || ''}
            onChange={(e) => change('stylePrompt', e.target.value)}
            rows={4}
            placeholder="例如：使用口语化表达；专有名词保留英文；人名采用常见译名…"
            spellCheck={false}
          />
        </div>
        <div className="form-actions">
          <button className="btn" onClick={() => onStylePreset('default')}>
            恢复默认
          </button>
          <span className="hint">
            改完点最底部的「保存」生效。目标语言由系统自动填入提示词，无需在这里重复写。
          </span>
        </div>
      </div>
      </div>
      ) : null}

      {tab === 'ui' ? (
      <div>
        <h3 className="section-title">窗口标题栏</h3>
        <div className="form">
          <label>标题栏</label>
          <label className="check">
            <input
              type="checkbox"
              checked={Boolean(s.ui && s.ui.useSystemTitleBar === false)}
              onChange={(e) => setS((prev) => ({ ...prev, ui: { ...(prev.ui || {}), useSystemTitleBar: !e.target.checked } }))}
            />
            去除系统标题栏
          </label>

          <label>退出方式</label>
          <select
            value={s.ui && s.ui.closeToTray ? 'tray' : 'exit'}
            onChange={(e) => setS((prev) => ({ ...prev, ui: { ...(prev.ui || {}), closeToTray: e.target.value === 'tray' } }))}
          >
            <option value="exit">直接退出程序</option>
            <option value="tray">最小化到系统托盘</option>
          </select>

          <label>启动时</label>
          <select
            value={!s.ui || s.ui.showOnStartup !== false ? 'show' : 'tray'}
            onChange={(e) => setS((prev) => ({ ...prev, ui: { ...(prev.ui || {}), showOnStartup: e.target.value === 'show' } }))}
          >
            <option value="show">直接显示窗口</option>
            <option value="tray">只显示系统托盘</option>
          </select>
        </div>
        <div className="shortcut-guide" style={{ marginTop: 14 }}>
          <p className="hint" style={{ margin: 0 }}>
            改完点下方按钮保存并立即应用。选了最小化到托盘时，点窗口关闭按钮只会把窗口藏到托盘；要彻底退出请右键托盘图标选「退出程序」。
          </p>
          <div>
            <button className="btn primary" disabled={saving} onClick={() => save()}>
              {saving ? '应用中…' : '保存并应用窗口设置'}
            </button>
          </div>
        </div>
      </div>
      ) : null}

      {tab === 'plugins' ? (
      <div>
        <div className="section-row">
          <h3 className="section-title">插件</h3>
          <button className="btn small primary" disabled={pluginBusy} onClick={() => installPlugin()}>
            {pluginBusy ? '安装中…' : '安装插件'}
          </button>
        </div>
        <p className="muted">
          插件位于 ~/.local/share/thinkerkit/plugins/。启用或禁用会立即生效。
        </p>
        {plugins.length === 0 ? (
          <p className="muted">还没有安装插件。</p>
        ) : (
          <div className="plugin-list">
            {plugins.map((pl) => {
              const enabled = pl.enabled !== false
              return (
                <div key={pl.id} className="plugin-row">
                  <span className="plugin-info">
                    {pl.name}
                    {pl.version ? <span className="muted"> v{pl.version}</span> : null}
                    {pl.description ? (
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>{pl.description}</span>
                    ) : null}
                  </span>
                  <div className="plugin-actions">
                    <button
                      className={'btn small' + (enabled ? ' primary' : '')}
                      onClick={() => togglePlugin(pl)}
                    >
                      {enabled ? '关闭' : '开启'}
                    </button>
                    <button className="btn small" onClick={() => uninstallPlugin(pl)}>
                      卸载
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {pluginMsg ? <span className="muted">{pluginMsg}</span> : null}
      </div>
      ) : null}

      {tab === 'proxy' ? (
      <div className="proxy-block">
        <h3 className="section-title">网络代理</h3>
        <p className="muted">
          访问 Groq / Gemini / OpenRouter 等海外接口通常需要代理。代理仅作用于翻译请求，不影响应用其它网络。
        </p>
        <div className="form">
          <label>代理模式</label>
          <select
            value={s.network?.proxyMode || 'direct'}
            onChange={(e) => changeNet('proxyMode', e.target.value)}
          >
            <option value="direct">不使用代理（直连）</option>
            <option value="system">跟随系统代理</option>
            <option value="manual">手动设置</option>
          </select>

          {s.network?.proxyMode === 'manual' ? (
            <>
              <label>协议</label>
              <select
                value={s.network?.proxyProtocol || 'http'}
                onChange={(e) => changeNet('proxyProtocol', e.target.value)}
              >
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
                <option value="socks5">SOCKS5</option>
              </select>

              <label>主机</label>
              <input
                type="text"
                value={s.network?.proxyHost || ''}
                onChange={(e) => changeNet('proxyHost', e.target.value)}
                placeholder="127.0.0.1"
              />

              <label>端口</label>
              <input
                type="text"
                value={s.network?.proxyPort || ''}
                onChange={(e) => changeNet('proxyPort', e.target.value)}
                placeholder="17000"
              />

              <label>绕过地址</label>
              <input
                type="text"
                value={s.network?.proxyBypass || ''}
                onChange={(e) => changeNet('proxyBypass', e.target.value)}
                placeholder="localhost,127.0.0.1"
              />
            </>
          ) : null}
        </div>
        <div className="form-actions proxy-actions">
          <button className="btn" disabled={proxyTesting} onClick={testProxy}>
            {proxyTesting ? '测试中…' : '测试代理'}
          </button>
          {proxyMsg ? <span className="muted">{proxyMsg}</span> : null}
        </div>
        <p className="hint">
          提示：本机常见代理为 127.0.0.1:17000。点「测试代理」会经当前代理访问
          https://www.gstatic.com/generate_204 验证连通性（不消耗 API Key）。改完记得点最底部「保存」。
        </p>
      </div>
      ) : null}

      {tab === 'shortcut' ? (
        <div className="settings-note">
          <p className={status.ok ? 'status-ok' : 'status-bad'}>
            当前快捷键状态：
            {status.ok
              ? `已生效（${status.accelerator}）${status.backend === 'kde' ? ' · 由 KDE 系统快捷键提供' : ''}`
              : `未生效${status.reason ? ' — ' + status.reason : ''}`}
          </p>
          {status.backend === 'kde' ? (
            <p className="hint">
              这里是直接从 KDE 快捷键服务读到的真实状态。点上方「注册 / 清除快捷键」会自动同步系统里的绑定，无需手动去系统设置配置。
            </p>
          ) : info.isWayland ? (
            <p className="hint">
              检测到 Wayland，当前未通过系统快捷键服务注册。如注册失败可手动在 KDE「系统设置 → 快捷键」绑定命令：
              <br />
              <code>{info.translateCommand}</code>{' '}
              <button className="btn small" onClick={() => window.api.copyText(info.translateCommand)}>
                复制命令
              </button>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="settings-footer">
        <div className="form-actions" style={{ marginTop: 0 }}>
          <button className="btn primary" disabled={saving} onClick={() => save()}>
            {saving ? '保存中…' : '保存设置'}
          </button>
          {msg ? <span className="muted">{msg}</span> : <span className="hint">保存对所有分类页里修改过的翻译参数生效（快捷键除外，快捷键点「注册」即生效）</span>}
        </div>
        <p className="hint" style={{ margin: '6px 0 0' }}>
          API Key 保存在本机（优先用系统密钥环加密），只在主进程使用，不会暴露给页面。
        </p>
      </div>
      </div>
      </div>
    </section>
  )
}
