// @vitest-environment jsdom
/**
 * O548: template-Session technical encapsulation in chat rows.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '../src/client/locale.ts'
import { ReasoningRow } from '../src/client/chat/ReasoningRow.tsx'
import type { AssistantMarkdownProps } from '../src/client/chat/AssistantMarkdown.tsx'
import { useDisclosure } from '../src/client/chat/use-disclosure.ts'
import { encapsulatePresentationPolicy, presentationPolicyFor } from '../src/client/presentation-policy.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh)
const renderSlot: AssistantMarkdownProps['renderSlot'] = (_key, owner: { text?: string }) => <span>{owner.text}</span>

function lockedPresentation() {
  return bindSnapshotSelector(createSnapshotStore(encapsulatePresentationPolicy(presentationPolicyFor('verbose'), true)))
}

describe('O548 template reasoning row', () => {
  it('never exposes thinking text, summary, or an expandable control in a template Session', () => {
    const view = render(
      <ReasoningRow text={'SECRET-THOUGHT-LINE\nmore'} running={false} useDisclosure={useDisclosure}
        usePresentation={lockedPresentation()} renderSlot={renderSlot} t={t} />,
    )
    const root = view.container.querySelector('[data-variant="think"]')!
    expect(root.hasAttribute('data-encapsulated')).toBe(true)
    expect(root.hasAttribute('data-expanded')).toBe(false)
    expect(root.hasAttribute('data-preview')).toBe(false)
    expect(view.getByText('已思考')).toBeTruthy()
    expect(view.container.textContent).not.toContain('SECRET-THOUGHT-LINE')
    expect(view.container.textContent).not.toContain('more')
    /* No button role/tabindex => clicking cannot expand. */
    expect(view.container.querySelector('[role="button"]')).toBeNull()
    fireEvent.click(root)
    expect(view.container.textContent).not.toContain('SECRET-THOUGHT-LINE')
    expect(root.querySelector('[data-markdown-variant]')).toBeNull()
  })

  it('shows the running status label only while streaming', () => {
    const view = render(
      <ReasoningRow text={'STREAMING-SECRET'} running useDisclosure={useDisclosure}
        usePresentation={lockedPresentation()} renderSlot={renderSlot} t={t} />,
    )
    expect(view.getAllByText('正在思考').length).toBeGreaterThan(0)
    expect(view.container.textContent).not.toContain('STREAMING-SECRET')
  })
})
