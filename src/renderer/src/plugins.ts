import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export interface PluginTool {
  id: string
  name: string
  icon?: string
  description?: string
  order: number
  Component: React.ComponentType
  plugin: true
}

export interface PluginData {
  /** 读取插件数据文件（相对 data/ 目录），不存在返回 null */
  read: (rel: string) => Promise<string | null>
  /** 写入插件数据文件（相对 data/ 目录，自动创建），返回是否成功与完整路径 */
  write: (rel: string, content: string) => Promise<{ ok: boolean; path?: string; message?: string }>
}

type ThinkerkitGlobal = {
  React: typeof React
  h: typeof React.createElement
  createElement: typeof React.createElement
  useState: typeof useState
  useEffect: typeof useEffect
  useMemo: typeof useMemo
  useRef: typeof useRef
  useCallback: typeof useCallback
  pluginData?: PluginData | null
}

let activePluginId: string | null = null

/**
 * 把宿主 React 与常用 hooks 注入全局，供插件使用（插件不自行 import React，
 * 也无需构建步骤）。插件入口为 ES module，导出 default 组件即可。
 * pluginData 绑定到当前打开的插件，插件用它读写自身 data/ 目录。
 */
function exposeHostToPlugins(): void {
  const pluginData: PluginData | null =
    activePluginId && window.api?.pluginDataRead && window.api?.pluginDataWrite
      ? {
          read: (rel: string) => window.api!.pluginDataRead(activePluginId!, rel),
          write: (rel: string, content: string) =>
            window.api!.pluginDataWrite(activePluginId!, rel, content)
        }
      : null

  const g: ThinkerkitGlobal = {
    React,
    h: React.createElement,
    createElement: React.createElement,
    useState,
    useEffect,
    useMemo,
    useRef,
    useCallback,
    pluginData
  }
  ;(window as unknown as { __thinkerkit?: ThinkerkitGlobal }).__thinkerkit = g
}

/** 绑定当前打开的插件，使其 window.__thinkerkit.pluginData 指向该插件的 data/ */
export function bindActivePlugin(id: string | null): void {
  activePluginId = id
  exposeHostToPlugins()
}

/** 读取 ~/.local/share/thinkerkit/plugins/ 下的插件并动态加载；坏插件跳过、不影响其它工具 */
export async function loadPluginTools(): Promise<PluginTool[]> {
  exposeHostToPlugins()
  if (!window.api?.getPlugins) return []

  let list: PluginInfo[] = []
  try {
    list = (await window.api.getPlugins()) || []
  } catch (err) {
    console.warn('[plugin] 读取插件列表失败:', err)
    return []
  }

  const out: PluginTool[] = []
  for (const p of list) {
    if (p.enabled === false) continue // 禁用的插件不加载
    try {
      const mod = await import(/* @vite-ignore */ p.url)
      const Component = mod.default
      if (typeof Component !== 'function') {
        console.warn('[plugin] 缺少默认导出的组件:', p.id)
        continue
      }
      out.push({
        id: p.id,
        name: p.name,
        icon: p.icon,
        description: p.description,
        order: p.order ?? 200,
        Component,
        plugin: true
      })
    } catch (err) {
      console.warn('[plugin] 加载失败:', p.id, err)
    }
  }
  return out
}
