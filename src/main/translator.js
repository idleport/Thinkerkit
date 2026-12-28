import { loadConfig, getActiveProviderConfig, decryptProviderKey } from './config'
import { translateWithFetch, normalizeKind } from './translationCore.mjs'
import { getSessionFetch } from './netSession'

/**
 * 主进程翻译入口：取当前生效接口（含其专属代理与密钥），按接口类型
 * （openai 大模型 / deepl 官方机器翻译 / mymemory 免 Key）发请求。
 */
export async function translate(text, targetLang) {
  const t = loadConfig().translation
  const active = getActiveProviderConfig()
  const kind = normalizeKind(active.kind)
  return translateWithFetch(getSessionFetch(active.id), {
    ...active,
    kind,
    targetLang: t.targetLang,
    stylePrompt: kind === 'openai' ? t.stylePrompt : ''
  }, text, targetLang || t.targetLang)
}

export async function translateWithConfig(prov, text, targetLang) {
  const kind = normalizeKind(prov.kind)
  return translateWithFetch(getSessionFetch(prov.id || 'default'), {
    id: prov.id || 'default',
    kind,
    email: prov.email || '',
    baseURL: prov.baseURL,
    model: prov.model,
    apiKey: prov.apiKey || '',
    targetLang: targetLang || 'zh-CN',
    stylePrompt: kind === 'openai' ? prov.stylePrompt : ''
  }, text, targetLang || 'zh-CN')
}

/** 按指定 provider 索引翻译（兼容旧调用；测试推荐走 translateWithConfig 直接传表单参数） */
export async function translateWithProvider(index, text, targetLang) {
  const t = loadConfig().translation
  const list = t.providers || []
  const p = list[index]
  if (!p) throw new Error('所选接口不存在')
  const kind = normalizeKind(p.kind)
  const apiKey = decryptProviderKey(p)
  return translateWithFetch(getSessionFetch(p.id), {
    id: p.id,
    kind,
    email: p.email || '',
    baseURL: p.baseURL,
    model: p.model,
    apiKey,
    targetLang: t.targetLang,
    stylePrompt: kind === 'openai' ? t.stylePrompt : ''
  }, text, targetLang || t.targetLang)
}
