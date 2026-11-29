/**
 * 资产 @ 候选行的 14px 单色线性图标（O166，2026-11-29）。
 * 声音=麦克风声波，形象=人像。MenuView 对非字符串 icon 以组件直接渲染。
 * 与 ReferenceIcon 同族（currentColor + 单色描边），在 @ 菜单里与文件/对话图标并排。
 */
import { type ReactNode } from 'react'
import type { IconProps } from './icons/props.tsx'

/** 声音资产图标：麦克风 + 声波弧。 */
export function AssetVoiceIcon(props: IconProps): ReactNode {
  const { size = 14, className } = props
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <rect x="6" y="1.5" width="4" height="8" rx="2" stroke="currentColor" strokeWidth="1.2" />
      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

/** 形象资产图标：人像头肩轮廓。 */
export function AssetFaceIcon(props: IconProps): ReactNode {
  const { size = 14, className } = props
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <circle cx="8" cy="5" r="2.6" stroke="currentColor" strokeWidth="1.2" />
      <path d="M2.8 14c0-2.6 2.3-4.7 5.2-4.7s5.2 2.1 5.2 4.7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}
