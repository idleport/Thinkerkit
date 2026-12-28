import { session } from 'electron'
import { buildProxyConfig } from './proxyConfig.mjs'

// 为每个接口维护独立的内存网络会话：各自代理互不影响，也不影响应用窗口网络/热更新。
const PARTITION_PREFIX = 'translate-net'
const cache = new Map()

function partitionFor(id) {
  return `${PARTITION_PREFIX}-${String(id || 'default')}`
}

export function getTranslateSession(id = 'default') {
  const key = partitionFor(id)
  if (!cache.has(key)) {
    cache.set(key, session.fromPartition(key))
  }
  return cache.get(key)
}

export async function applyProxy(net, id = 'default') {
  const ses = getTranslateSession(id)
  const cfg = buildProxyConfig(net)
  await ses.setProxy(cfg)
  return ses
}

export function getSessionFetch(id = 'default') {
  const ses = getTranslateSession(id)
  return (url, opts) => ses.fetch(url, opts)
}
