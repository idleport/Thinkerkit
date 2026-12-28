// 纯函数：把设置里的 network 配置转成 Electron ProxyConfig，便于单元测试。
export function buildProxyConfig(net) {
  const n = net || {}
  const mode = n.proxyMode || 'direct'

  if (mode === 'system') return { mode: 'system' }

  if (mode === 'manual') {
    const proto = n.proxyProtocol || 'http'
    const host = String(n.proxyHost || '').trim()
    const port = String(n.proxyPort || '').trim()
    if (!host || !port) return { mode: 'direct' }
    return {
      mode: 'fixed_servers',
      proxyRules: `${proto}://${host}:${port}`,
      proxyBypassRules: String(n.proxyBypass || 'localhost,127.0.0.1').trim()
    }
  }

  return { mode: 'direct' }
}
