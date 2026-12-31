// 示例插件：把本目录复制到 ~/.local/share/thinkerkit/plugins/hello/ 后重启应用即可看到。
// 宿主注入 window.__thinkerkit（React 与常用 hooks）；pluginData 读写当前插件自身的
// ~/.local/share/thinkerkit/plugins/hello/data/ 目录，插件无需关心路径。
const { React, useState, useEffect } = window.__thinkerkit
const h = React.createElement

export default function HelloTool() {
  const [saved, setSaved] = useState('尚未保存')

  useEffect(() => {
    const d = window.__thinkerkit.pluginData
    if (!d) return
    // 写入插件数据（相对 data/ 目录，自动创建），再读回验证
    d.write('hello.json', JSON.stringify({ from: 'plugin', ts: Date.now() })).then((r) => {
      if (r && r.ok) setSaved('已保存：' + r.path)
      else setSaved('保存失败')
    })
    d.read('hello.json').then((v) => {
      if (v) setSaved('读回：' + v)
    })
  }, [])

  return h('section', { className: 'panel tool' },
    h('header', { className: 'tool-head' },
      h('h2', null, '打个招呼'),
      h('span', { className: 'muted' }, saved)
    ),
    h('p', { className: 'muted' }, '这是来自插件的工具页面，数据存于插件自身的 data/ 目录。')
  )
}
