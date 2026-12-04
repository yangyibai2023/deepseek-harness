/**
 * ⭐O297（2026-12-05 用户拍板）：设置 → 通用「模板向导默认模式」。
 *
 * 双模式规范（此前只写在标杆向导的隐式实践里，用户点名成文）：
 *   · 标准模式（默认）＝**一页只填一个输入**——「人是很笨的，内容多了就
 *     觉得乱、不想做了」（用户原话）；
 *   · 高级模式＝一页填一组（section）。
 * 本行改的是**默认值**（localStorage `hl-tpl-wizard-mode`）；向导头部的
 * 切换按钮只影响当前这次填写，不写默认值。
 * 存储走 localStorage + 事件广播（跨包共享：ConsoleBody 在 ui-sidebar-right，
 * 本行在 ui-conversation，不引跨包依赖）。
 */
import { useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './EnterBehaviorRow.module.css'

export type TplWizardDefaultMode = 'standard' | 'advanced'
export const TPL_WIZARD_MODE_KEY = 'hl-tpl-wizard-mode'
export const TPL_WIZARD_MODE_EVENT = 'hl:tpl-wizard-mode-changed'

export function readTplWizardDefaultMode(): TplWizardDefaultMode {
  try {
    return localStorage.getItem(TPL_WIZARD_MODE_KEY) === 'advanced' ? 'advanced' : 'standard'
  } catch {
    return 'standard'
  }
}

export function writeTplWizardDefaultMode(mode: TplWizardDefaultMode): void {
  try { localStorage.setItem(TPL_WIZARD_MODE_KEY, mode) } catch { /* 非致命 */ }
  window.dispatchEvent(new CustomEvent(TPL_WIZARD_MODE_EVENT, { detail: { mode } }))
}

export type TplWizardModeRowProps =
  PropsRuntime<'settings.general.item'>
  & PropsLocale<'conversation'>

export function TplWizardModeRow({ t }: TplWizardModeRowProps) {
  const [mode, setMode] = useState<TplWizardDefaultMode>(() => readTplWizardDefaultMode())
  const [open, setOpen] = useState(false)
  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{t('settings.tplmode.title')}</div>
        <div className={css.desc}>{t('settings.tplmode.description')}</div>
      </div>
      <Menu
        open={open}
        onClose={() => { setOpen(false) }}
        items={[
          { id: 'standard', label: t('settings.tplmode.standard') },
          { id: 'advanced', label: t('settings.tplmode.advanced') },
        ]}
        selectedId={mode}
        onSelect={(id) => {
          setOpen(false)
          const next = id === 'advanced' ? 'advanced' : 'standard'
          setMode(next)
          writeTplWizardDefaultMode(next)
        }}
        align="end"
        portal
        anchor={(
          <button
            type="button"
            className={css.selector}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => { setOpen(value => !value) }}
          >
            {mode === 'advanced' ? t('settings.tplmode.advanced') : t('settings.tplmode.standard')}
            <IconChevronDownOutlineRegular className={css.chevron} />
          </button>
        )}
      />
    </div>
  )
}
