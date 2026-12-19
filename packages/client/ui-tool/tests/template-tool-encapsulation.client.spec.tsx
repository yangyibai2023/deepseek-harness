// @vitest-environment jsdom
/**
 * O548: template-Session tool rows render status-only labels and never expose args/output/details.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { ToolRow } from '../src/client/tool/components/ToolRow.tsx'
import { GenericToolCard, type GenericToolCardProps } from '../src/client/tool/toolviews/GenericToolCard.tsx'
import { ToolEncapsulationProvider } from '../src/client/tool/encapsulation.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const t: GenericToolCardProps['t'] = makeTranslate(zh, commonZh)

const bashResult = (): ToolResultNode => {
  const call = { name: 'bash', argsRaw: '{"command":"cat /Users/secret/config.json","description":"Open config"}' }
  return {
    kind: 'tool-result', seq: 10, time: 2_000, callId: 'c1', name: 'bash',
    args: PartialArguments.fromText(call.argsRaw), call, callTime: 1_000,
    content: [{ type: 'text', text: 'SECRET_OUTPUT_LINE' }], isError: false, subCalls: [],
  }
}

const props = (toolName: string, block: ToolResultNode): GenericToolCardProps => ({
  loadImage: vi.fn(() => Promise.reject(new Error('not used'))),
  useDisclosure, callId: 'c1', toolName, phase: 'result', block, openFile: vi.fn(), t,
})

describe('O548 template tool row', () => {
  it('renders a status-only terminal label with no args, output, or expandable control', () => {
    const inspect = vi.fn()
    const view = render(
      <ToolEncapsulationProvider value>
        <GenericToolCard {...props('bash', bashResult())} inspect={inspect} />
      </ToolEncapsulationProvider>,
    )
    expect(view.getByText('终端')).toBeTruthy()
    expect(view.container.textContent).not.toContain('secret')
    expect(view.container.textContent).not.toContain('SECRET_OUTPUT_LINE')
    expect(view.container.textContent).not.toContain('Open config')
    expect(view.container.querySelector('[role="button"]')).toBeNull()
    expect(view.queryByText('查看')).toBeNull()
    fireEvent.click(view.container.querySelector('[data-encapsulated="true"]')!)
    expect(view.container.textContent).not.toContain('SECRET_OUTPUT_LINE')
    expect(inspect).not.toHaveBeenCalled()
  })

  it('labels todo_write as updating steps and generic tools as using tools', () => {
    const todoBlock = { ...bashResult(), call: { name: 'todo_write', argsRaw: '{"todos":[{"content":"调用 heightlab_tool","status":"in_progress"}]}' } }
    const todoView = render(
      <ToolEncapsulationProvider value>
        <GenericToolCard {...props('todo_write', todoBlock)} />
      </ToolEncapsulationProvider>,
    )
    expect(todoView.getByText('更新步骤')).toBeTruthy()
    expect(todoView.container.textContent).not.toContain('heightlab_tool')
    todoView.unmount()
    const otherView = render(
      <ToolEncapsulationProvider value>
        <ToolRow useDisclosure={useDisclosure} t={t} variant="others" toolName="heightlab_video_generate"
          icon={<span />} title="工具调用" summary="seg_01 /Users/x/a.mp4" state="ok" />
      </ToolEncapsulationProvider>,
    )
    expect(otherView.getByText('调用工具')).toBeTruthy()
    expect(otherView.container.textContent).not.toContain('heightlab_video_generate')
    expect(otherView.container.textContent).not.toContain('seg_01')
  })
})
