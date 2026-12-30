// 纯函数翻译核心（不依赖 electron），便于用 node 直接做单元/联调测试。
// 调用方传入 fetch 实现（生产用 electron net.fetch，测试用全局 fetch）。

const LANG_NAMES = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어'
}

export function langLabel(code) {
  return LANG_NAMES[code] || code || '简体中文'
}

export const DEFAULT_STYLE_PROMPT =
  'Translate accurately and naturally, keeping the tone of the original. ' +
  'Keep technical terms, product names, code and URLs unchanged.'

/**
 * 风格预设：{ label, prompt }。prompt 为「附加要求」，会拼在固定基础提示词之后。
 * 留空字符串表示不附加任何要求。
 */
export const STYLE_PRESETS = [
  {
    id: 'default',
    label: '通用（准确自然）',
    prompt: DEFAULT_STYLE_PROMPT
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
    prompt:
      'This is literary text. Preserve the style, imagery, rhythm and emotional tone of the original.'
  },
  {
    id: 'none',
    label: '不附加要求',
    prompt: ''
  }
]

export function buildSystemPrompt(targetLang, stylePrompt) {
  const base =
    `You are a professional translation engine. Translate the user's text into ${langLabel(targetLang)}. ` +
    'Output ONLY the translation, with no explanations, no surrounding quotes, and preserve the original line breaks and formatting. ' +
    'Do not add any commentary.'
  const extra = String(stylePrompt || '').trim()
  return extra ? `${base}\n\nAdditional requirements: ${extra}` : base
}

export function buildMessages(text, targetLang, stylePrompt) {
  return [
    { role: 'system', content: buildSystemPrompt(targetLang, stylePrompt) },
    { role: 'user', content: String(text) }
  ]
}

export const PROVIDER_KINDS = ['openai', 'deepl', 'mymemory']

export function normalizeKind(kind) {
  return PROVIDER_KINDS.includes(kind) ? kind : 'openai'
}

const DEEPL_TARGET_LANG = {
  'zh-CN': 'ZH',
  'zh-TW': 'ZH-HANT',
  en: 'EN',
  ja: 'JA',
  ko: 'KO'
}

const MYMEMORY_LANG = {
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  en: 'en',
  ja: 'ja',
  ko: 'ko'
}

export function deeplTargetLang(code) {
  return DEEPL_TARGET_LANG[code] || String(code || 'zh-CN').toUpperCase()
}

/** MyMemory 源语言按目标语言与文本是否含中文做启发式选择，避免源与目标相同 */
export function myMemoryLangPair(text, targetLang) {
  const t = MYMEMORY_LANG[targetLang] || 'zh-CN'
  const guess = /[\u4e00-\u9fff]/.test(String(text || '')) ? 'zh-CN' : 'en'
  const src = guess === t ? (t === 'en' ? 'zh-CN' : 'en') : guess
  return `${src}|${t}`
}

/** MyMemory 单次 q 参数限制 500 bytes（UTF-8），按码点安全截断到不超过 480 字节 */
export function truncateUtf8(str, maxBytes = 480) {
  const s = String(str || '')
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s
  let out = ''
  for (const ch of s) {
    if (Buffer.byteLength(out + ch, 'utf8') > maxBytes) break
    out += ch
  }
  return out
}

function decodeBasicEntities(s) {
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/**
 * 构造不同「翻译方式」的请求（纯函数，不发网络请求）：
 * - openai：OpenAI 兼容大模型 /chat/completions
 * - deepl：DeepL 官方机器翻译 POST {baseURL}/v2/translate（baseURL 区分免费 api-free / 专业 api）
 * - mymemory：MyMemory 免 Key 官方 GET {baseURL}/get?q=...&langpair=...
 */
export function buildTranslationRequest(cfg, text, targetLang) {
  if (!cfg) throw new Error('未配置接口')
  const kind = normalizeKind(cfg.kind)
  const lang = targetLang || cfg.targetLang || 'zh-CN'

  if (kind === 'openai') {
    const base = String(cfg.baseURL || '').replace(/\/+$/, '')
    if (!base) throw new Error('未配置接口地址（baseURL）')
    if (!cfg.model) throw new Error('未配置模型（model）')
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(base)
    if (!cfg.apiKey && !isLocal) throw new Error('尚未配置 API Key，请到「设置」里填写')
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`
    return {
      url: `${base}/chat/completions`,
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model,
        messages: buildMessages(text, lang, cfg.stylePrompt),
        temperature: 0.2,
        stream: false
      })
    }
  }

  if (kind === 'deepl') {
    const base = String(cfg.baseURL || 'https://api-free.deepl.com').replace(/\/+$/, '')
    if (!cfg.apiKey) throw new Error('尚未填写 DeepL API Key，请到「设置 → 接口配置」里填写')
    return {
      url: `${base}/v2/translate`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `DeepL-Auth-Key ${cfg.apiKey}`
      },
      body: JSON.stringify({
        text: [String(text)],
        target_lang: deeplTargetLang(lang)
      })
    }
  }

  // mymemory：无需 API Key；可选填邮箱作为 de 参数提升免费额度
  const base = String(cfg.baseURL || 'https://api.mymemory.translated.net').replace(/\/+$/, '')
  const params = new URLSearchParams()
  params.set('q', truncateUtf8(text, 480))
  params.set('langpair', myMemoryLangPair(text, lang))
  params.set('mt', '1')
  if (cfg.email && String(cfg.email).trim()) params.set('de', String(cfg.email).trim())
  return { url: `${base}/get?${params.toString()}`, method: 'GET', headers: {} }
}

/** 解析响应为译文；识别业务层状态码（如 MyMemory HTTP 200 但 responseStatus=429 塞警告文本） */
export function parseTranslationData(kindInput, data) {
  const kind = normalizeKind(kindInput)
  if (kind === 'openai') {
    const content = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : null
    if (!content) throw new Error('接口未返回翻译内容')
    return String(content).trim()
  }
  if (kind === 'deepl') {
    const text = data && Array.isArray(data.translations) && data.translations[0]
      ? data.translations[0].text
      : null
    if (!text) throw new Error('DeepL 未返回翻译内容')
    return String(text).trim()
  }
  // mymemory
  const rs = data ? Number(data.responseStatus) : 0
  const out = data && data.responseData ? data.responseData.translatedText : ''
  const details = String((data && (data.responseDetails || out)) || '')
  if (rs === 200 && out && !/^MYMEMORY/i.test(out.trim())) {
    return decodeBasicEntities(out).trim()
  }
  if (rs === 429 || /quota|free translations|limit/i.test(details)) {
    throw new Error('MyMemory 今日免费额度已用完（匿名额度按 IP 共享为 5000 字符/天；可在接口里填邮箱升到 50000 字符/天，或换 DeepL 接口）')
  }
  throw new Error('MyMemory 返回错误' + (rs ? `（${rs}）` : '') + (details ? `：${details.slice(0, 120)}` : ''))
}

export async function translateWithFetch(fetchImpl, cfg, text, targetLang) {
  const kind = normalizeKind(cfg && cfg.kind)
  const req = buildTranslationRequest(cfg, text, targetLang)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)

  let res
  try {
    res = await fetchImpl(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal: controller.signal
    })
  } catch (err) {
    clearTimeout(timer)
    if (err && err.name === 'AbortError') throw new Error('请求超时（30 秒），请检查网络后重试')
    throw new Error('网络请求失败：' + (err && err.message ? err.message : String(err)))
  }
  clearTimeout(timer)

  let data = null
  try {
    data = await res.json()
  } catch {
    data = null
  }

  if (!res.ok) {
    const detail = (data && data.error && data.error.message) ||
      (data && data.message) ||
      (data && typeof data === 'object' ? JSON.stringify(data).slice(0, 200) : '')
    if (res.status === 401 || res.status === 403) throw new Error(`API Key 无效或未授权（${res.status}）`)
    if (res.status === 429) throw new Error('触发限流（429），请稍后再试或降低频率')
    if (res.status === 456) throw new Error('DeepL 免费字符额度已用完（456），请等下月重置或换其它接口')
    throw new Error(`接口返回 ${res.status}${detail ? '：' + detail : ''}`)
  }

  if (!data) throw new Error('接口返回了非 JSON 内容')
  return parseTranslationData(kind, data)
}
