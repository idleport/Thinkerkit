import { useEffect, useState } from 'react'

export const meta = {
  id: 'settings',
  name: '设置',
  icon: '⚙️',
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

  if (!s) {
    return (
      <section className="panel tool">
        <p className="muted">加载中…</p>
      </section>
    )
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

  function addProvider() {
    setProviders((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        name: '新接口',
        baseURL: '',
        model: '',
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

  async function save() {
    setSaving(true)
    setMsg('')
    try {
      const patch = {
        currentIndex: curIdx,
        providers: providers.map((p) => ({
          id: p.id,
          name: p.name,
          baseURL: p.baseURL,
          model: p.model,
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
        maxChars: Number(s.maxChars) || 4000,
        stylePrompt: s.stylePrompt || ''
      }
      const ns = await window.api.saveSettings(patch)
      setS(ns)
      setProviders(ns.providers || [])
      setCurIdx(ns.currentIndex || 0)
      setPKeys({})
      setMsg('已保存')
    } catch (err) {
      setMsg('保存失败：' + ((err && err.message) || err))
    } finally {
      setSaving(false)
    }
  }

  async function test() {
    setTesting(true)
    setMsg('')
    try {
      const r = await window.api.testProvider({ providerIndex: curIdx })
      setMsg(r.message)
    } catch (err) {
      setMsg('测试失败：' + ((err && err.message) || err))
    } finally {
      setTesting(false)
    }
  }

  async function testProviderAt(idx) {
    setTestMsgs((prev) => ({ ...prev, [idx]: '测试中…' }))
    try {
      const r = await window.api.testProvider({ providerIndex: idx })
      setTestMsgs((prev) => ({ ...prev, [idx]: r.message }))
    } catch (err) {
      setTestMsgs((prev) => ({ ...prev, [idx]: '失败：' + ((err && err.message) || err) }))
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

  const status = s.shortcutStatus || {}
  const info = s.info || {}

  return (
    <section className="panel tool">
      <header className="tool-head">
        <h2>⚙️ 设置</h2>
        <span className="muted">翻译接口与快捷键</span>
      </header>

      <div className="providers-block">
        <div className="section-row">
          <h3 className="section-title">翻译接口（可多选）</h3>
          <button className="btn small" onClick={addProvider}>
            + 添加接口
          </button>
        </div>
        <p className="muted">
          可配置多个接口，点某个卡片即设为「当前生效接口」（实心边框）。每个接口可单独配 Key、模型和代理。
        </p>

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
                {p.hasApiKey ? <span className="tag ok">已配 Key</span> : <span className="tag">未配 Key</span>}
                {idx === curIdx ? <span className="tag cur">当前</span> : null}
              </div>
              <div className="provider-card-actions">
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

              {testMsgs[idx] ? <div className="wide status-bad">{testMsgs[idx]}</div> : null}
            </div>
          </div>
        ))}
      </div>

      <div className="form">
        <label>目标语言</label>
        <select value={s.targetLang} onChange={(e) => change('targetLang', e.target.value)}>
          {LANGS.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>

        <label>触发模式</label>
        <select value={s.triggerMode} onChange={(e) => change('triggerMode', e.target.value)}>
          <option value="ask">每次询问（弹出窗口，点按钮才翻译）</option>
          <option value="auto">自动翻译（弹出即翻译）</option>
          <option value="off">关闭（不注册快捷键、不弹窗）</option>
        </select>

        <label>全局快捷键</label>
        <div className="shortcut-row">
          <input
            type="text"
            value={s.shortcut || ''}
            onChange={(e) => change('shortcut', e.target.value)}
            onKeyDown={onShortcutKeyDown}
            placeholder="点击此框后直接按键，或输入如 CommandOrControl+Alt+T"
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
        <div className="wide hint">
          {status.backend === 'kde' ? (
            <>
              点输入框后直接按下组合键（如 Ctrl+Alt+Q），再点「注册」即可——会直接注册为 <b>KDE 系统全局快捷键</b>（不再依赖在
              Wayland 下容易失效的 Electron 快捷键接口）。生效后在任意程序里选中文字按该键，就会弹出显示原文的小窗。
              点「测试」会立刻触发一次已注册的快捷键并尝试弹出小窗；「清除快捷键」会解绑指向本应用的全局快捷键。
              改快捷键请以「注册 / 清除快捷键」按钮为准，页面底部的「保存」按钮只管翻译参数。
            </>
          ) : (
            <>
              点输入框后直接按下组合键（如 Ctrl+Alt+Q）即可填入，也可手动输入；点「注册」保存生效，「清除快捷键」注销并清空。
              注册成功后，在任意程序里选中一段文字，再按该快捷键，就会弹出小窗口显示选中的原文。
            </>
          )}
        </div>
        {shortcutMsg ? (
          <div className={`wide ${status.ok ? 'status-ok' : 'status-bad'}`}>{shortcutMsg}</div>
        ) : null}

        <label>弹窗位置</label>
        <label className="check">
          <input
            type="checkbox"
            checked={Boolean(s.popupAtCursor)}
            onChange={(e) => change('popupAtCursor', e.target.checked)}
          />
          跟随鼠标光标
        </label>

        <label>最大字符数</label>
        <input
          type="number"
          value={s.maxChars}
          onChange={(e) => change('maxChars', e.target.value)}
          min="200"
          max="20000"
        />

        <div className="form-actions">
          <button className="btn primary" disabled={saving} onClick={save}>
            {saving ? '保存中…' : '保存'}
          </button>
          <button className="btn" disabled={testing} onClick={test}>
            {testing ? '测试中…' : '测试当前接口'}
          </button>
          {msg ? <span className="muted">{msg}</span> : null}
        </div>
      </div>

      <div className="prompt-block">
        <h3 className="section-title">翻译提示词</h3>
        <p className="muted">
          基础要求（只输出译文、保留换行）始终生效；下面是你的「附加要求」，可自由修改，影响翻译的风格与术语处理。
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
            改完点上方「保存」生效。目标语言由系统自动填入提示词，无需在这里重复写。
          </span>
        </div>
      </div>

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
          https://www.gstatic.com/generate_204 验证连通性（不消耗 API Key）。
        </p>
      </div>

      <div className="settings-note">
        <p className={status.ok ? 'status-ok' : 'status-bad'}>
          快捷键状态：
          {status.ok
            ? `已生效（${status.accelerator}）${status.backend === 'kde' ? ' · 由 KDE 系统快捷键提供' : ''}`
            : `未生效 — ${status.reason || '未知'}`}
        </p>
        {status.backend === 'kde' ? (
          <div className="hint">
            <p>
              此处显示的是从 KDE 快捷键服务实时读取的真实绑定状态。点上方「注册 / 清除快捷键」会自动在 KDE 里新增、更新或解绑名为「Thinkerkit 选中文本」的条目，无需再手动去系统设置里配置。
            </p>
            <p>
              底层触发命令（供排查参考）：
              <code>{info.translateCommand}</code>{' '}
              <button className="btn small" onClick={() => window.api.copyText(info.translateCommand)}>
                复制命令
              </button>
            </p>
          </div>
        ) : info.isWayland ? (
          <div className="hint">
            <p>
              检测到 Wayland：若上面显示未注册，可在 KDE「系统设置 → 快捷键 → 自定义」里新建命令快捷键并填入：
            </p>
            <p>
              <code>{info.translateCommand}</code>{' '}
              <button className="btn small" onClick={() => window.api.copyText(info.translateCommand)}>
                复制命令
              </button>
            </p>
          </div>
        ) : null}
        <p className="hint">
          API Key 保存在本机（优先用系统密钥环加密），只在主进程使用，不会暴露给页面。
        </p>
      </div>
    </section>
  )
}
