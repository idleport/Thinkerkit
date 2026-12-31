import { protocol } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { xdgDataDir } from './config'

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

/** 扫描插件目录，返回可用插件清单（坏清单跳过并打日志，不抛错） */
export function listPlugins(): PluginInfo[] {
  const root = pluginsDir()
  if (!existsSync(root)) return []
  const out: PluginInfo[] = []
  const seenIds = new Set<string>() // 插件间 id 去重：重复的跳过，保留先出现的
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
        url: `${PLUGIN_SCHEME}://${id}/${entry}`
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
