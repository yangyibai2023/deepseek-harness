// @vitest-environment jsdom
/** Reasoning-effort declarations: inheritance, explicit levels, and off. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModelReasoningEfforts } from '../src/client/ModelReasoningEfforts.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const renderRow = (model: Record<string, unknown> = { id: 'k3.2-flash' }, disabled = false) => {
  const onChange = vi.fn()
  render(<ModelReasoningEfforts model={model} position={1} disabled={disabled} t={key => en[key]} onChange={onChange} />)
  return { onChange, combobox: screen.getByRole<HTMLSelectElement>('combobox', { name: `${en.modelReasoningEfforts} 1` }) }
}

describe('reasoning efforts', () => {
  it('keeps the catalog capability inherited until the user opts in', () => {
    const { onChange, combobox } = renderRow()
    expect(combobox.value).toBe('inherit')
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('enables the common gateway levels and keeps unrelated fields', () => {
    const { onChange, combobox } = renderRow({ id: 'k3.2-flash', contextWindow: 262144 })
    fireEvent.change(combobox, { target: { value: 'custom' } })
    expect(onChange).toHaveBeenCalledWith({
      id: 'k3.2-flash', contextWindow: 262144, reasoningEfforts: { low: 'low', medium: 'medium', high: 'high' },
    })
  })

  it('declares no thinking with false and deletes the field when returning to inherit', () => {
    const { onChange, combobox } = renderRow({ id: 'plain', reasoningEfforts: false })
    fireEvent.change(combobox, { target: { value: 'inherit' } })
    expect(onChange).toHaveBeenLastCalledWith({ id: 'plain' })
    expect(onChange.mock.calls[0]?.[0]).not.toHaveProperty('reasoningEfforts')
    cleanup()
    const second = renderRow({ id: 'plain' })
    fireEvent.change(second.combobox, { target: { value: 'none' } })
    expect(second.onChange).toHaveBeenCalledWith({ id: 'plain', reasoningEfforts: false })
  })

  it('toggles individual levels, off, and keeps the last thinking level', () => {
    const onChange = vi.fn()
    render(<ModelReasoningEfforts
      model={{ id: 'k3.2-flash', reasoningEfforts: { low: 'low', high: 'high', max: 'max' } }}
      position={2} disabled={false} t={key => en[key]} onChange={onChange}
    />)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelEffortLow }).checked).toBe(true)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelEffortMedium }).checked).toBe(false)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelEffortOff }).checked).toBe(false)

    fireEvent.click(screen.getByRole('checkbox', { name: en.modelEffortMedium }))
    expect(onChange).toHaveBeenLastCalledWith({
      id: 'k3.2-flash', reasoningEfforts: { low: 'low', high: 'high', max: 'max', medium: 'medium' },
    })
    fireEvent.click(screen.getByRole('checkbox', { name: en.modelEffortOff }))
    expect(onChange).toHaveBeenLastCalledWith({
      id: 'k3.2-flash', reasoningEfforts: { low: 'low', high: 'high', max: 'max', off: null },
    })
    fireEvent.click(screen.getByRole('checkbox', { name: en.modelEffortHigh }))
    expect(onChange).toHaveBeenLastCalledWith({
      id: 'k3.2-flash', reasoningEfforts: { low: 'low', max: 'max' },
    })
    cleanup()

    const single = vi.fn()
    render(<ModelReasoningEfforts
      model={{ id: 'single', reasoningEfforts: { high: 'high' } }} position={1}
      disabled={false} t={key => en[key]} onChange={single}
    />)
    const last = screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelEffortHigh })
    expect(last.checked).toBe(true)
    expect(last.disabled).toBe(true)
    last.click()
    expect(single).not.toHaveBeenCalled()
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.modelEffortLow }).disabled).toBe(false)
  })

  it('preserves custom wire spellings while editing other levels', () => {
    const onChange = vi.fn()
    render(<ModelReasoningEfforts
      model={{ id: 'custom-wire', reasoningEfforts: { high: 'high', max: 'ultra' } }} position={1}
      disabled={false} t={key => en[key]} onChange={onChange}
    />)
    fireEvent.click(screen.getByRole('checkbox', { name: en.modelEffortLow }))
    expect(onChange).toHaveBeenCalledWith({
      id: 'custom-wire', reasoningEfforts: { high: 'high', max: 'ultra', low: 'low' },
    })
  })

  it('disables every control while read-only or saving', () => {
    const { onChange, combobox } = renderRow({ id: 'locked', reasoningEfforts: { low: 'low', high: 'high' } }, true)
    expect(combobox.disabled).toBe(true)
    for (const checkbox of screen.getAllByRole<HTMLInputElement>('checkbox')) {
      expect(checkbox.disabled).toBe(true)
      checkbox.click()
    }
    expect(onChange).not.toHaveBeenCalled()
  })
})
