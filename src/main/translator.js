import { loadConfig, getActiveProviderConfig, decryptProviderKey } from './config'
import { translateWithFetch } from './translationCore.mjs'
import { getSessionFetch } from './netSession'

/**
 * 主进程使用的翻译入口：取当前生效接口（含明文 Key 与其专属代理），
 * 用「翻译专用会话」发起请求。
 */
export async function translate(text, targetLang) {
  const t = loadConfig().translation
  const active = getActiveProviderConfig()
  if (!active.apiKey) throw new Error('尚未配置 API Key，请到「设置」里填写')
  const cfg = {
    ...active,
    targetLang: t.targetLang,
    stylePrompt: t.stylePrompt
  }
  return translateWithFetch(getSessionFetch(active.id), cfg, text, targetLang || t.targetLang)
}

/** 按指定 provider 索引翻译（设置页「用该接口测试」时用） */
export async function translateWithProvider(index, text, targetLang) {
  const t = loadConfig().translation
  const list = t.providers || []
  const p = list[index]
  if (!p) throw new Error('所选接口不存在')
  // 解出该 provider 的明文 Key（encrypted 或明文）
  const apiKey = decryptProviderKey(p)
  if (!apiKey) throw new Error(`接口「${p.name || p.id}」尚未配置 API Key`)
  return translateWithFetch(getSessionFetch(p.id), {
    id: p.id,
    baseURL: p.baseURL,
    model: p.model,
    apiKey,
    targetLang: t.targetLang,
    stylePrompt: t.stylePrompt
  }, text, targetLang || t.targetLang)
}
