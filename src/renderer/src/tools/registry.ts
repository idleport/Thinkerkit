// 工具自动注册：新增工具只需往本目录丢一个 .tsx 文件（导出 meta 与默认组件）。
// Vite 的 import.meta.glob 会在构建时把匹配到的模块全部收进来，无需手动维护清单。
const modules = import.meta.glob('./*.{tsx,jsx}', { eager: true })

const seen = new Set()

export const toolList = Object.entries(modules)
  .map(([path, mod]: [string, { meta?: { id: string; name: string; order?: number; icon?: string }; default?: React.ComponentType }]) => {
    const meta = mod.meta
    if (!meta || !meta.id || !meta.name) {
      console.warn(`[tool] 已忽略缺少 meta（需含 id、name）的工具文件: ${path}`)
      return null
    }
    if (seen.has(meta.id)) {
      console.warn(`[tool] 检测到重复的工具 id「${meta.id}」，已忽略: ${path}`)
      return null
    }
    seen.add(meta.id)
    return { ...meta, Component: mod.default }
  })
  .filter(Boolean)
  .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
