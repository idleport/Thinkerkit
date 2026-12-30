import { app, safeStorage } from 'electron'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { DEFAULT_STYLE_PROMPT } from './translationCore'

function defaultProvider(id, baseURL, model) {
  return {
    id,
    kind: 'openai',
    name: id,
    baseURL,
    model,
    apiKeyEnc: null,
    apiKeyPlain: null,
    proxyMode: 'direct',
    proxyProtocol: 'http',
    proxyHost: '127.0.0.1',
    proxyPort: '17000',
    proxyBypass: 'localhost,127.0.0.1'
  }
}

const DEFAULT_PROVIDERS = [
  defaultProvider('groq', 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile'),
  defaultProvider('gemini', 'https://generativelanguage.googleapis.com/v1beta/openai/', 'gemini-2.5-flash'),
  defaultProvider('openrouter', 'https://openrouter.ai/api/v1', 'meta-llama/llama-3.3-70b-instruct:free'),
  defaultProvider('custom', '', '')
]

const DEFAULTS = {
  version: 1,
  translation: {
    provider: 'groq',
    currentIndex: 0,
    providers: DEFAULT_PROVIDERS,
    // 以下字段为单接口时期的旧结构，保留以兼容已有配置文件
    baseURL: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    apiKeyEnc: null,
    apiKeyPlain: null,
    targetLang: 'zh-CN',
    triggerMode: 'ask',
    shortcut: 'CommandOrControl+Alt+T',
    popupAtCursor: true,
    popupWidth: 520,
    popupHeight: 360,
    maxChars: 4000,
    stylePrompt: DEFAULT_STYLE_PROMPT
  },
  network: {
    proxyMode: 'direct',
    proxyProtocol: 'http',
    proxyHost: '127.0.0.1',
    proxyPort: '17000',
    proxyBypass: 'localhost,127.0.0.1'
  },
  ui: {
    useSystemTitleBar: true,
    closeToTray: false,
    showOnStartup: true
  },
  screenshot: {
    shortcut: ''
  }
}

let cache = null

function configPath() {
  return join(app.getPath('userData'), 'thinkerkit.config.json')
}

function isObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v)
}

function deepMerge(base, patch) {
  const out = isObject(base) ? { ...base } : {}
  if (!isObject(patch)) return out
  for (const [k, v] of Object.entries(patch)) {
    if (isObject(v) && isObject(out[k])) out[k] = deepMerge(out[k], v)
    else out[k] = v
  }
  return out
}

export function loadConfig(): Record<string, any> {
  if (cache) return cache
  let raw = {}
  try {
    const p = configPath()
    if (existsSync(p)) raw = JSON.parse(readFileSync(p, 'utf8'))
  } catch (err) {
    console.error('[config] 读取失败，使用默认配置:', err)
  }
  cache = deepMerge(JSON.parse(JSON.stringify(DEFAULTS)), raw)
  return cache
}

function persist() {
  try {
    const p = configPath()
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, JSON.stringify(cache, null, 2), 'utf8')
  } catch (err) {
    console.error('[config] 写入失败:', err)
  }
}

export function saveConfig(patch) {
  const cur = loadConfig()
  cache = deepMerge(cur, isObject(patch) ? patch : {})
  persist()
  return cache
}

export function setApiKey(key) {
  const cfg = loadConfig()
  if (safeStorage.isEncryptionAvailable()) {
    cfg.translation.apiKeyEnc = safeStorage.encryptString(key).toString('base64')
    cfg.translation.apiKeyPlain = null
  } else {
    // 系统密钥环不可用时的降级：明文存储（仅本机用户可读），并在界面提示
    cfg.translation.apiKeyPlain = key
    cfg.translation.apiKeyEnc = null
  }
  persist()
}

export function getApiKey() {
  const t = loadConfig().translation
  if (t.apiKeyEnc) {
    try {
      return safeStorage.decryptString(Buffer.from(t.apiKeyEnc, 'base64'))
    } catch (err) {
      console.error('[config] 解密 API Key 失败:', err)
      return null
    }
  }
  return t.apiKeyPlain || null
}

export function hasApiKey() {
  return Boolean(getApiKey())
}

/** 返回给渲染层的设置：绝不包含明文 Key，也不暴露加密串 */
export function getPublicSettings() {
  const cfg = loadConfig()
  const t = cfg.translation
  const n = cfg.network

  // 多接口：以 providers 为准（当前接口由 currentIndex 指向），兼容旧配置
  const providers = (t.providers && t.providers.length)
    ? t.providers.map(toPublicProvider)
    : [{ ...toPublicProvider(t), id: t.provider || 'current' }]
  const curIdx = t.currentIndex != null && t.currentIndex >= 0 && t.currentIndex < providers.length
    ? t.currentIndex
    : 0

  return {
    provider: t.provider,
    currentIndex: curIdx,
    providers,
    baseURL: t.baseURL,
    model: t.model,
    targetLang: t.targetLang,
    triggerMode: t.triggerMode,
    shortcut: t.shortcut,
    popupAtCursor: t.popupAtCursor,
    popupWidth: t.popupWidth || 520,
    popupHeight: t.popupHeight || 360,
    maxChars: t.maxChars,
    stylePrompt: t.stylePrompt,
    hasApiKey: providers.some((p) => p.hasApiKey),
    network: {
      proxyMode: n.proxyMode,
      proxyProtocol: n.proxyProtocol,
      proxyHost: n.proxyHost,
      proxyPort: n.proxyPort,
      proxyBypass: n.proxyBypass
    },
    ui: {
      useSystemTitleBar: !cfg.ui || cfg.ui.useSystemTitleBar !== false,
      closeToTray: Boolean(cfg.ui && cfg.ui.closeToTray),
      showOnStartup: !cfg.ui || cfg.ui.showOnStartup !== false
    },
    screenshotShortcut: (cfg.screenshot && cfg.screenshot.shortcut) || ''
  }
}

/** 把单个 provider（含密钥字段）转成不含密钥的公开形态 */
function toPublicProvider(p) {
  const key = getProviderApiKey(p)
  return {
    id: p.id || 'current',
    kind: p.kind || 'openai',
    name: p.name || p.id || 'current',
    baseURL: p.baseURL || '',
    email: p.email || '',
    model: p.model || '',
    proxyMode: p.proxyMode || 'direct',
    proxyProtocol: p.proxyProtocol || 'http',
    proxyHost: p.proxyHost || '127.0.0.1',
    proxyPort: p.proxyPort || '17000',
    proxyBypass: p.proxyBypass || 'localhost,127.0.0.1',
    hasApiKey: Boolean(key)
  }
}

function getProviderApiKey(p) {
  if (!p) return null
  if (p.apiKeyEnc) {
    try {
      return safeStorage.decryptString(Buffer.from(p.apiKeyEnc, 'base64'))
    } catch (err) {
      console.error('[config] 解密 provider API Key 失败:', err)
      return null
    }
  }
  return p.apiKeyPlain || null
}

/** 供主进程其它模块取指定 provider 的明文 Key（仅主进程使用） */
export function decryptProviderKey(p) {
  return getProviderApiKey(p)
}

/** 供主进程其它模块加密指定 provider 的 Key（仅主进程使用） */
export function encryptProviderKey(key) {
  if (safeStorage.isEncryptionAvailable()) {
    return { apiKeyEnc: safeStorage.encryptString(key).toString('base64'), apiKeyPlain: null }
  }
  return { apiKeyEnc: null, apiKeyPlain: key }
}

/** 当前生效的接口配置（主进程使用，含明文 Key），兼容旧单接口结构 */
export function getActiveProviderConfig() {
  const t = loadConfig().translation
  if (Array.isArray(t.providers) && t.providers.length) {
    const idx = t.currentIndex != null && t.currentIndex >= 0 ? t.currentIndex : 0
    const p = t.providers[Math.min(idx, t.providers.length - 1)] || {}
    return {
      id: p.id || 'current',
      kind: p.kind || 'openai',
      name: p.name || p.id || 'current',
      email: p.email || '',
      baseURL: p.baseURL || t.baseURL,
      model: p.model || t.model,
      apiKey: getProviderApiKey(p),
      network: {
        proxyMode: p.proxyMode || 'direct',
        proxyProtocol: p.proxyProtocol || 'http',
        proxyHost: p.proxyHost || '127.0.0.1',
        proxyPort: p.proxyPort || '17000',
        proxyBypass: p.proxyBypass || 'localhost,127.0.0.1'
      }
    }
  }
  // 旧配置：用 translation 顶层字段
  return {
    id: t.provider,
    kind: t.kind || 'openai',
    name: t.provider,
    email: '',
    baseURL: t.baseURL,
    model: t.model,
    apiKey: getApiKey(),
    network: loadConfig().network
  }
}

/** 保存多接口配置；未提供 providers 时保持原样（兼容旧调用） */
export function saveProviders(providers, currentIndex) {
  const cfg = loadConfig()
  const normalized = providers
    .map((p, i) => ({
      id: p.id || `provider-${i}`,
      kind: p.kind || 'openai',
      name: p.name || p.id || `provider-${i}`,
      baseURL: p.baseURL || '',
      model: p.model || '',
      email: p.email || '',
      apiKeyEnc: p.apiKeyEnc || null,
      apiKeyPlain: p.apiKeyPlain || null,
      proxyMode: p.proxyMode || 'direct',
      proxyProtocol: p.proxyProtocol || 'http',
      proxyHost: p.proxyHost || '127.0.0.1',
      proxyPort: p.proxyPort || '17000',
      proxyBypass: p.proxyBypass || 'localhost,127.0.0.1'
    }))
    .filter((p) => p.baseURL || p.id)
  cfg.translation.providers = normalized
  cfg.translation.currentIndex = Number.isInteger(currentIndex) ? currentIndex : 0
  // 顶层同步，便于旧字段兼容
  if (normalized[cfg.translation.currentIndex]) {
    cfg.translation.provider = normalized[cfg.translation.currentIndex].id
    cfg.translation.baseURL = normalized[cfg.translation.currentIndex].baseURL
    cfg.translation.model = normalized[cfg.translation.currentIndex].model
  }
  persist()
  return cfg
}

// ---------- XDG 目录（Linux 规范：数据放 ~/.local/share，状态放 ~/.local/state）----------
import os from 'node:os'

export function xdgDataDir(): string {
  return join(os.homedir(), '.local', 'share', 'thinkerkit')
}

export function xdgStateDir(): string {
  return join(os.homedir(), '.local', 'state', 'thinkerkit')
}
