import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { migrateLegacyLocalStorage } from './migrateLegacy'
import './styles.css'

// 先完成旧 localStorage → XDG 的一次性迁移再渲染，避免默认值覆盖旧偏好
migrateLegacyLocalStorage().finally(() => {
  createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
})
