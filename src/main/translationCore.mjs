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

/**
 * 从配置提取实际调用参数（兼容调用方传入的扁平对象或主进程的
 * { id, baseURL, model, apiKey, network } 结构）。
 */
export function buildProviderConfig(cfg) {
  if (!cfg) throw new Error('未配置接口')
  const base = String(cfg.baseURL || '').replace(/\/+$/, '')
  if (!base) throw new Error('未配置接口地址（baseURL）')
  if (!cfg.model) throw new Error('未配置模型（model）')
  return { baseURL: base, model: cfg.model, apiKey: cfg.apiKey, stylePrompt: cfg.stylePrompt }
}

export async function translateWithFetch(fetchImpl, cfg, text, targetLang) {
  const { baseURL, model, apiKey, stylePrompt } = buildProviderConfig(cfg)

  const url = `${baseURL}/chat/completions`
  const body = {
    model,
    messages: buildMessages(text, targetLang || cfg.targetLang, stylePrompt),
    temperature: 0.2,
    stream: false
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)

  let res
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    })
  } catch (err) {
    clearTimeout(timer)
    if (err && err.name === 'AbortError') throw new Error('请求超时（30 秒），请检查网络后重试')
    throw new Error('网络请求失败：' + (err && err.message ? err.message : String(err)))
  }
  clearTimeout(timer)

  if (!res.ok) {
    let detail = ''
    try {
      const j = await res.json()
      detail = (j && j.error && j.error.message) || JSON.stringify(j)
    } catch {
      try {
        detail = await res.text()
      } catch {
        /* ignore */
      }
    }
    if (res.status === 401) throw new Error('API Key 无效或未授权（401）')
    if (res.status === 403) throw new Error('无权访问该接口（403）')
    if (res.status === 429) throw new Error('触发限流（429），请稍后再试或降低频率')
    throw new Error(`接口返回 ${res.status}${detail ? '：' + detail : ''}`)
  }

  const data = await res.json()
  const content = data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : null
  if (!content) throw new Error('接口未返回翻译内容')
  return String(content).trim()
}
