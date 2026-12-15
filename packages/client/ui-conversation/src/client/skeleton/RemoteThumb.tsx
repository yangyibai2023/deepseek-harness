/**
 * ⭐O254（1216 用户实测「资产卡远程图片无加载占位（慢网下先显示空灰块）」）：
 * 远程缩略图的**加载占位骨架 + 失败占位**组件。
 *
 * ## 为什么需要
 * 资产空间「形象与声音」页的人物/形象封面是**公网 https 图片**，首次加载在慢网下
 * 需要几百毫秒到数秒。此前 `<img>` 没有任何加载态：加载完成前只显示一块空灰底
 * （`thumbStyle` 的 background），用户容易误判「图片丢了/没保存成功」。
 *
 * ## 判据（用户原话的反面）
 * - 加载中：骨架（灰底 + 居中「加载中…」淡字）——不是空灰块；
 * - 加载成功：图片淡入（不闪烁）；
 * - 加载失败：占位（「图片未加载」）——**不假报成功**；
 * - 未提供 src：不算失败，显示「无图」占位。
 *
 * ⛔ 不为了「首屏就要有图」而把远程图改成同步等 —— 会拖慢整页。
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'

const placeholderBase: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: 'rgba(127,127,127,0.10)',
  color: 'var(--dsw-alias-label-tertiary, #8a9097)',
  fontSize: 11,
  textAlign: 'center',
}

export function RemoteThumb(props: {
  src?: string | null | undefined
  alt?: string
  style: CSSProperties
  /** 无图时的文案（默认「无图」） */
  emptyText?: string
  /** 加载失败时的文案（默认「图片未加载」） */
  errorText?: string
}): ReactNode {
  const { src, alt, style } = props
  const hasSrc = typeof src === 'string' && src !== ''
  const [state, setState] = useState<'loading' | 'ok' | 'error' | 'empty'>(hasSrc ? 'loading' : 'empty')

  useEffect(() => {
    setState(typeof src === 'string' && src !== '' ? 'loading' : 'empty')
  }, [src])

  if (!hasSrc || state === 'empty') {
    return (
      <div style={{ ...style, ...placeholderBase }} data-thumb-state="empty" aria-label={alt ?? ''}>
        {props.emptyText ?? '无图'}
      </div>
    )
  }
  if (state === 'error') {
    return (
      <div style={{ ...style, ...placeholderBase }} data-thumb-state="error" aria-label={alt ?? ''}>
        {props.errorText ?? '图片未加载'}
      </div>
    )
  }
  return (
    <div style={{ ...style, position: 'relative', overflow: 'hidden', padding: 0 }} data-thumb-state={state}>
      {state === 'loading'
        ? (
          <div
            style={{
              ...placeholderBase,
              position: 'absolute', inset: 0,
            }}
            data-thumb-skeleton="1"
          >
            加载中…
          </div>
        )
        : null}
      <img
        src={src}
        alt={alt ?? ''}
        onLoad={() => setState('ok')}
        onError={() => setState('error')}
        style={{
          width: '100%', height: '100%', objectFit: 'cover', display: 'block',
          opacity: state === 'loading' ? 0 : 1,
          transition: 'opacity .15s ease',
        }}
      />
    </div>
  )
}
