import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'

interface LegacyMigrationDirs {
  oldScreenshotDir?: string
  dataDir?: string
}

function moveFile(src: string, dst: string): boolean {
  if (existsSync(dst)) return false
  try {
    renameSync(src, dst)
  } catch (err) {
    if (err && (err as NodeJS.ErrnoException).code === 'EXDEV') {
      copyFileSync(src, dst)
      unlinkSync(src)
    } else {
      throw err
    }
  }
  return true
}

/**
 * 旧数据迁移与归位（按类型分子目录）：
 * 1) ~/Pictures/Thinkerkit 下的旧截图 → ~/.local/share/thinkerkit/screenshots/
 * 2) XDG Data 根目录下散落的 png → screenshots/ 子目录
 * 3) XDG Data 根目录下的 notes.md → notes/notes.md
 * 不覆盖已存在的同名文件，迁移后空目录会删除。
 */
export function migrateLegacyScreenshots(dirs: LegacyMigrationDirs = {}): number {
  const dataDir = dirs.dataDir ?? join(os.homedir(), '.local', 'share', 'thinkerkit')
  const oldDir = dirs.oldScreenshotDir ?? join(os.homedir(), 'Pictures', 'Thinkerkit')
  const shotDir = join(dataDir, 'screenshots')
  const notesDir = join(dataDir, 'notes')
  let moved = 0

  try {
    mkdirSync(shotDir, { recursive: true })

    if (existsSync(oldDir)) {
      for (const name of readdirSync(oldDir)) {
        const src = join(oldDir, name)
        if (!statSync(src).isFile()) continue
        if (moveFile(src, join(shotDir, name))) moved++
      }
      if (readdirSync(oldDir).length === 0) rmdirSync(oldDir)
    }

    if (existsSync(dataDir)) {
      for (const name of readdirSync(dataDir)) {
        if (!/\.png$/i.test(name)) continue
        const src = join(dataDir, name)
        if (!statSync(src).isFile()) continue
        if (moveFile(src, join(shotDir, name))) moved++
      }

      // 根目录旧 notes.md → notes/notes.md
      const rootNotes = join(dataDir, 'notes.md')
      if (existsSync(rootNotes) && statSync(rootNotes).isFile()) {
        mkdirSync(notesDir, { recursive: true })
        if (moveFile(rootNotes, join(notesDir, 'notes.md'))) moved++
      }
    }
  } catch (err) {
    console.error('[migrate] 数据归位失败:', err)
  }
  return moved
}
