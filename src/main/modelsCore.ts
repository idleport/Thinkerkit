// 纯函数：把各提供商 /models 返回的 JSON 归一化成统一结构，便于测试与展示。
// 兼容 Groq / OpenRouter / Gemini(OpenAI 兼容) 等常见字段。
export function normalizeModels(data) {
  const arr = (data && (data.data || data.models)) || []
  if (!Array.isArray(arr)) return []
  return arr
    .map((m) => ({
      id: m.id || m.name || m.model || '',
      name: m.name || m.id || m.model || '',
      description: m.description || '',
      ownedBy: m.owned_by || m.ownedBy || '',
      contextLength: m.context_length || m.context_window || m.max_context_length || 0,
      pricing: m.pricing || null
    }))
    .filter((m) => m.id)
}
