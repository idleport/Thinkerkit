import { protocol } from 'electron'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { xdgDataDir, xdgStateDir } from './config'

/** 插件协议：把插件目录映射成 URL（thinkerkit-plugin://<id>/<文件>） */
export const PLUGIN_SCHEME = 'thinkerkit-plugin'

export interface PluginInfo {
  id: string
  name: string
  icon?: string
  description?: string
  order: number
  version?: string
  url: string
  enabled: boolean
}

interface PluginManifest {
  id?: string
  name?: string
  icon?: string
  description?: string
  order?: number
  version?: string
  entry?: string
  apiVersion?: number
}

const SAFE_ID = /^[a-z0-9][a-z0-9_-]*$/

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
}

/** 插件目录：~/.local/share/thinkerkit/plugins/ */
export function pluginsDir(): string {
  return join(xdgDataDir(), 'plugins')
}

function readManifest(dir: string): PluginManifest | null {
  try {
    const p = join(dir, 'plugin.json')
    if (!existsSync(p)) return null
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch (err) {
    console.warn('[plugin] plugin.json 解析失败:', dir, err)
    return null
  }
}

function pluginDirById(id: string): string | null {
  const root = pluginsDir()
  if (!existsSync(root)) return null
  const direct = join(root, id)
  if (existsSync(direct) && statSync(direct).isDirectory()) {
    const m = readManifest(direct)
    if (m && String(m.id || id) === id) return direct
  }
  try {
    for (const name of readdirSync(root)) {
      const dir = join(root, name)
      if (dir === direct) continue
      try {
        if (!statSync(dir).isDirectory()) continue
        const m = readManifest(dir)
        if (m && String(m.id || name) === id) return dir
      } catch {
        /* skip */
      }
    }
  } catch {
    /* skip */
  }
  return null
}

/**
 * 插件数据目录：~/.local/share/thinkerkit/plugins/<id>/data/
 * 插件运行时持久化自己的数据（缓存/产出/状态）统一放这里，和插件代码同目录。
 */
export function pluginDataDir(id: string): string | null {
  const dir = pluginDirById(id)
  if (!dir) return null
  return join(dir, 'data')
}

interface PluginDataPath {
  ok: boolean
  path?: string
  message?: string
}

/** 把相对路径解析到插件 data 目录内，拦截越界（../、绝对路径等） */
function resolvePluginDataPath(id: string, rel: string): PluginDataPath {
  const base = pluginDataDir(id)
  if (!base) return { ok: false, message: '插件不存在或数据目录不可用' }
  if (typeof rel !== 'string' || rel.length === 0) return { ok: false, message: '相对路径不能为空' }
  const baseResolved = resolve(base)
  const target = resolve(baseResolved, rel)
  if (target !== baseResolved && !target.startsWith(baseResolved + sep)) {
    return { ok: false, message: '路径越界，仅允许插件自身的 data 目录' }
  }
  return { ok: true, path: target }
}

/** 读取插件数据文件，不存在返回 null */
export function readPluginData(id: string, rel: string): string | null {
  const r = resolvePluginDataPath(id, rel)
  if (!r.ok) return null
  try {
    if (!existsSync(r.path) || !statSync(r.path).isFile()) return null
    return readFileSync(r.path, 'utf8')
  } catch (err) {
    console.warn('[plugin-data] 读取失败:', id, rel, err)
    return null
  }
}

/** 写入插件数据文件，自动创建 data 目录 */
export function writePluginData(id: string, rel: string, content: string): PluginDataPath {
  const r = resolvePluginDataPath(id, rel)
  if (!r.ok) return r
  try {
    mkdirSync(resolve(pluginDataDir(id) || ''), { recursive: true })
    writeFileSync(r.path, String(content ?? ''), 'utf8')
    return { ok: true, path: r.path }
  } catch (err) {
    console.warn('[plugin-data] 写入失败:', id, rel, err)
    return { ok: false, message: String((err && (err as Error).message) || err) }
  }
}

/** 读取 state.json 中被禁用的插件 id 集合（缺省为空 = 全部启用） */
function disabledPluginIds(): Set<string> {
  try {
    const f = join(xdgStateDir(), 'state.json')
    if (!existsSync(f)) return new Set()
    const st = JSON.parse(readFileSync(f, 'utf8'))
    return new Set(Array.isArray(st?.disabledPlugins) ? st.disabledPlugins.map(String) : [])
  } catch {
    return new Set()
  }
}

export interface PluginInstallResult {
  ok: boolean
  id?: string
  name?: string
  message?: string
}

/** 从本地目录安装插件：校验 plugin.json，复制到 ~/.local/share/thinkerkit/plugins/<id>/ */
export function installPluginFromDir(srcDir: string): PluginInstallResult {
  try {
    if (!srcDir || !existsSync(srcDir) || !statSync(srcDir).isDirectory()) {
      return { ok: false, message: '请选择一个插件目录' }
    }
    const m = readManifest(srcDir)
    if (!m) return { ok: false, message: '该目录下没有有效的 plugin.json' }
    const id = String(m.id || '').trim()
    if (!SAFE_ID.test(id)) return { ok: false, message: `插件 id 不合法：${id || '（缺少 id）'}` }
    if (!m.name) return { ok: false, message: '插件缺少 name' }

    const dest = join(pluginsDir(), id)
    if (existsSync(dest)) return { ok: false, message: `插件「${m.name}」已安装（id: ${id}）` }

    mkdirSync(pluginsDir(), { recursive: true })
    cpSync(srcDir, dest, { recursive: true })
    return { ok: true, id, name: String(m.name) }
  } catch (err) {
    console.warn('[plugin] 安装失败:', err)
    return { ok: false, message: String((err && (err as Error).message) || err) }
  }
}

/** 卸载插件：删除插件目录（含插件数据 data/），并清理禁用记录 */
export function uninstallPlugin(id: string): { ok: boolean; message?: string } {
  if (!SAFE_ID.test(id)) return { ok: false, message: '插件 id 不合法' }
  const dir = pluginDirById(id)
  if (!dir) return { ok: false, message: '插件不存在' }
  try {
    rmSync(dir, { recursive: true, force: true })
    // 从 state.json 的 disabledPlugins 里移除该 id，避免残留
    try {
      const f = join(xdgStateDir(), 'state.json')
      if (existsSync(f)) {
        const st = JSON.parse(readFileSync(f, 'utf8'))
        if (Array.isArray(st?.disabledPlugins)) {
          st.disabledPlugins = st.disabledPlugins.filter((x: unknown) => String(x) !== id)
          writeFileSync(f, JSON.stringify(st, null, 2), 'utf8')
        }
      }
    } catch {
      /* 清理禁用记录失败不影响卸载 */
    }
    return { ok: true }
  } catch (err) {
    console.warn('[plugin] 卸载失败:', err)
    return { ok: false, message: String((err && (err as Error).message) || err) }
  }
}

/** 扫描插件目录，返回可用插件清单（坏清单跳过并打日志，不抛错） */
export function listPlugins(): PluginInfo[] {
  const root = pluginsDir()
  if (!existsSync(root)) return []
  const out: PluginInfo[] = []
  const seenIds = new Set<string>() // 插件间 id 去重：重复的跳过，保留先出现的
  const disabled = disabledPluginIds()
  let entries: string[] = []
  try {
    entries = readdirSync(root)
  } catch {
    return []
  }
  for (const name of entries) {
    const dir = join(root, name)
    try {
      if (!statSync(dir).isDirectory()) continue
      const m = readManifest(dir)
      if (!m) continue
      const id = String(m.id || name)
      if (!SAFE_ID.test(id)) {
        console.warn(`[plugin] 非法的插件 id，已跳过：${id}`)
        continue
      }
      if (seenIds.has(id)) {
        console.warn(`[plugin] 检测到重复的插件 id「${id}」，已跳过：${name}`)
        continue
      }
      seenIds.add(id)
      if (!m.name) {
        console.warn(`[plugin] 插件缺少 name，已跳过：${id}`)
        continue
      }
      const entry = String(m.entry || 'index.js').replace(/^\/+/, '')
      out.push({
        id,
        name: String(m.name),
        icon: m.icon,
        description: m.description,
        order: Number.isFinite(m.order) ? Number(m.order) : 200,
        version: m.version,
        url: `${PLUGIN_SCHEME}://${id}/${entry}`,
        enabled: !disabled.has(id)
      })
    } catch (err) {
      console.warn('[plugin] 读取插件失败:', name, err)
    }
  }
  return out.sort((a, b) => a.order - b.order)
}

/** 必须在 app ready 之前调用：把插件协议登记为特权 scheme */
export function registerPluginScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PLUGIN_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
    }
  ])
}

/** app ready 之后调用：注册协议处理器，把插件目录映射成 URL（带路径穿越防护） */
export function registerPluginProtocol(): void {
  protocol.handle(PLUGIN_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const id = decodeURIComponent(url.hostname)
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      const dir = pluginDirById(id)
      if (!dir) return new Response('Not Found', { status: 404 })

      const base = resolve(dir)
      const target = resolve(base, rel || 'index.js')
      if (target !== base && !target.startsWith(base + sep)) {
        return new Response('Forbidden', { status: 403 })
      }
      if (!existsSync(target) || !statSync(target).isFile()) {
        return new Response('Not Found', { status: 404 })
      }
      const data = readFileSync(target)
      const type = MIME[extname(target).toLowerCase()] || 'application/octet-stream'
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'content-type': type,
          'access-control-allow-origin': '*',
          'cache-control': 'no-cache'
        }
      })
    } catch (err) {
      console.warn('[plugin] 协议请求失败:', request.url, err)
      return new Response('Bad Request', { status: 400 })
    }
  })
}
