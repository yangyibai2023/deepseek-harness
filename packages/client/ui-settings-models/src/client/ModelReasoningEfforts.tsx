/** Reasoning-effort declarations shared by pi-ai catalog rows. */

import type { ReactNode } from 'react'
import { Checkbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DeepSeekModelDraft } from './DeepSeekModelsEditor.tsx'
import type { ModelsKey } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Levels a row may declare, in escalation order; each maps to its own wire spelling. */
const EFFORT_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
type EffortLevel = (typeof EFFORT_LEVELS)[number]

/** Label key for each offered level. */
const EFFORT_LABELS: Readonly<Record<EffortLevel, ModelsKey>> = {
  minimal: 'modelEffortMinimal',
  low: 'modelEffortLow',
  medium: 'modelEffortMedium',
  high: 'modelEffortHigh',
  xhigh: 'modelEffortXhigh',
  max: 'modelEffortMax',
}

/** What the row's stored value means: untouched, declared off, or explicit levels. */
type EffortMode = 'inherit' | 'none' | 'custom'

/** A stored declaration; only `off` may carry a null wire spelling. */
type EffortDict = Record<string, string | null>

/** Levels a newly enabled declaration starts with: the most common gateway set. */
const DEFAULT_EFFORTS: Readonly<EffortDict> = { low: 'low', medium: 'medium', high: 'high' }

/** Read the stored declaration without trusting its shape. */
function readEfforts(value: unknown): { mode: EffortMode; dict: EffortDict } {
  if (value === false) return { mode: 'none', dict: {} }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return { mode: 'custom', dict: value as EffortDict }
  }
  return { mode: 'inherit', dict: {} }
}

/** Props of {@link ModelReasoningEfforts}. */
interface ModelReasoningEffortsProps {
  /** Effective model row, including fields outside the curated editor. */
  model: DeepSeekModelDraft
  /** One-based row position for the accessible group label. */
  position: number
  /** Prevent changes while read-only or saving. */
  disabled: boolean
  /** Section copy. */
  t: (key: ModelsKey) => string
  /** Replace this row, preserving unrelated configuration. */
  onChange: (model: DeepSeekModelDraft) => void
}

/**
 * Edit a pi-ai model's reasoning-effort declaration. Absent keeps the installed
 * catalog entry's capability, `false` declares a non-reasoning model, and a
 * non-empty level set declares the offered levels (each level sends its own
 * name on the wire).
 * @param props - model declaration and row replacement action.
 * @returns the inheritance selector and, when enabled, its level checkboxes.
 */
export function ModelReasoningEfforts({ model, position, disabled, t, onChange }: ModelReasoningEffortsProps): ReactNode {
  const { mode, dict } = readEfforts(model['reasoningEfforts'])
  const declared = (level: string): boolean => Object.prototype.hasOwnProperty.call(dict, level)
  const activeLevels = EFFORT_LEVELS.filter(level => declared(level) && dict[level] !== null)

  const changeMode = (next: EffortMode): void => {
    if (next === mode) return
    if (next === 'inherit') {
      const copy = { ...model }
      Reflect.deleteProperty(copy, 'reasoningEfforts')
      onChange(copy)
      return
    }
    if (next === 'none') {
      onChange({ ...model, reasoningEfforts: false })
      return
    }
    onChange({ ...model, reasoningEfforts: { ...DEFAULT_EFFORTS } })
  }

  const toggleLevel = (level: EffortLevel | 'off', checked: boolean): void => {
    const next: EffortDict = { ...dict }
    if (checked) {
      // `off` with no wire spelling means "supported, send nothing"; every
      // other level sends its own canonical name on the wire.
      next[level] = level === 'off' ? null : level
    } else {
      Reflect.deleteProperty(next, level)
    }
    onChange({ ...model, reasoningEfforts: next })
  }

  return (
    <fieldset className={styles['modelReasoningEfforts']} aria-label={`${t('modelReasoningEfforts')} ${String(position)}`}>
      <legend className={styles['modelFieldLabel']}>{t('modelReasoningEfforts')}</legend>
      <select
        className={`${styles['input']} ${styles['selectInput']} ${styles['modelEffortSelect']}`}
        value={mode}
        aria-label={`${t('modelReasoningEfforts')} ${String(position)}`}
        disabled={disabled}
        onChange={(event) => { changeMode(event.target.value as EffortMode) }}
      >
        <option value="inherit">{t('modelEffortsInherit')}</option>
        <option value="none">{t('modelEffortsUnsupported')}</option>
        <option value="custom">{t('modelEffortsCustom')}</option>
      </select>
      {mode === 'inherit' ? <span className={styles['modelFieldLabel']}>{t('modelEffortsInheritHint')}</span> : null}
      {mode === 'custom'
        ? (
          <>
            <div className={styles['modelEffortChoices']}>
              <Checkbox
                label={t('modelEffortOff')}
                checked={declared('off')}
                disabled={disabled}
                onChange={(checked) => { toggleLevel('off', checked) }}
              />
              {EFFORT_LEVELS.map((level) => {
                const checked = declared(level) && dict[level] !== null
                return (
                  <Checkbox
                    key={level}
                    label={t(EFFORT_LABELS[level])}
                    checked={checked}
                    disabled={disabled || (checked && activeLevels.length === 1)}
                    onChange={(nextChecked) => { toggleLevel(level, nextChecked) }}
                  />
                )
              })}
            </div>
            <span className={styles['modelFieldLabel']}>{t('modelEffortsHint')}</span>
          </>
        )
        : null}
    </fieldset>
  )
}
