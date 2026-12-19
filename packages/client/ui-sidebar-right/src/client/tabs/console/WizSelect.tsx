/**
 * ⭐O550 F2（1219 用户实测「写作/文案面板的弹出框和我们的 UI 并不相符」）：
 * 模板向导里的单选字段此前用原生 `<select>`——WKWebView/Tauri 下弹出的是
 * 系统菜单，与设计系统完全两套观感。这里换成设计系统 `Menu`（同一份
 * ui-primitives 菜单、同一 z-index/圆角/选中对勾/键盘导航）。
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './console.module.css'

export type WizSelectOption = string | { readonly value: string; readonly label: string }

function normalize(option: WizSelectOption): { value: string; label: string } {
  return typeof option === 'string' ? { value: option, label: option } : option
}

function WizSelect({ value, options, onChange }: {
  value: string
  options: readonly WizSelectOption[]
  onChange: (next: string) => void
}): ReactNode {
  const [open, setOpen] = useState(false)
  const opts = options.map(normalize)
  const currentValue = value !== '' ? value : (opts[0]?.value ?? '')
  const currentLabel = opts.find(o => o.value === currentValue)?.label ?? currentValue
  return (
    <Menu
      open={open}
      onClose={() => { setOpen(false) }}
      portal
      align="start"
      dense
      className={css.wizSelect}
      listClassName={css.wizSelectMenu}
      selectedId={currentValue}
      items={opts.map(o => ({ id: o.value, label: o.label }))}
      onSelect={(id) => { onChange(id); setOpen(false) }}
      anchor={(
        <button
          type="button"
          className={css.wizSelectTrigger}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => { setOpen(v => !v) }}
        >
          <span className={css.wizSelectValue}>{currentLabel}</span>
          <span className={css.wizSelectChevron}><IconChevronDownOutlineRegular /></span>
        </button>
      )}
    />
  )
}

export { WizSelect }
