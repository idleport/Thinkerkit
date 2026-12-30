// 一次性迁移：把旧版存在 localStorage 的便签 / 主题 / 侧栏折叠搬到 XDG 目录
// （便签 → ~/.local/share/thinkerkit/notes/notes.md，主题/侧栏 → ~/.local/state/thinkerkit/state.json）
// 成功写入新位置后删除旧 key，避免下次启动重复迁移。
const LEGACY_NOTES_KEY = 'thinkerkit.notes'
const LEGACY_THEME_KEY = 'thinkerkit.theme'
const LEGACY_NAV_KEY = 'thinkerkit.navCollapsed'

export async function migrateLegacyLocalStorage(): Promise<void> {
  const api = window.api
  if (!api) return
  try {
    const legacyNotes = localStorage.getItem(LEGACY_NOTES_KEY)
    const legacyTheme = localStorage.getItem(LEGACY_THEME_KEY)
    const legacyNav = localStorage.getItem(LEGACY_NAV_KEY)

    // 便签：旧值非空且新文件为空时才迁
    if (legacyNotes !== null && legacyNotes.trim() && api.getNotes && api.saveNotes) {
      const curNotes = (await api.getNotes()) ?? ''
      if (!String(curNotes).trim()) {
        const r = await api.saveNotes(legacyNotes)
        if (!r || !r.ok) return
      }
    }

    // 主题 / 侧栏：新状态缺省或是默认值时，采用旧值
    const themeValid = legacyTheme === 'light' || legacyTheme === 'dark'
    const navValid = legacyNav === '0' || legacyNav === '1'
    if ((themeValid || navValid) && api.getState && api.saveState) {
      const cur = (await api.getState()) ?? {}
      const patch: { theme?: string; navCollapsed?: boolean } = {}
      if (themeValid && (cur.theme === undefined || (cur.theme === 'light' && legacyTheme === 'dark'))) {
        patch.theme = legacyTheme
      }
      if (navValid) {
        const want = legacyNav === '1'
        if (cur.navCollapsed === undefined || (cur.navCollapsed === false && want)) {
          patch.navCollapsed = want
        }
      }
      if (Object.keys(patch).length) {
        const r = await api.saveState(patch)
        if (!r || !r.ok) return
      }
    }

    // 迁移完成（或无需迁移）后清掉旧 key
    localStorage.removeItem(LEGACY_NOTES_KEY)
    localStorage.removeItem(LEGACY_THEME_KEY)
    localStorage.removeItem(LEGACY_NAV_KEY)
  } catch (err) {
    console.error('[migrate] 旧 localStorage 迁移失败:', err)
  }
}
