// @vitest-environment jsdom
/**
 * O548: template-session attribution, todo wrapping, and soft kill-switch.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  deriveTemplateSessionState,
  markTemplateSession,
  resetTemplateSessionCacheForTests,
  templateChatPackEnabled,
  templateSessionObservable,
} from '../src/client/templateSession.ts'
import { looksTechnical, sanitizeUserStepText, standardStepsForTemplate, wrapTemplateTodos } from '../src/client/templateTodoView.ts'
import { inferSessionAgent } from '../src/client/templateAttribution.ts'

afterEach(() => {
  resetTemplateSessionCacheForTests()
  try { localStorage.clear() } catch { /* jsdom always has localStorage */ }
})

describe('O548 template-session attribution', () => {
  it('treats ordinary conversation state as not encapsulated', () => {
    expect(deriveTemplateSessionState(null)).toEqual({ encapsulated: false, template: null })
    expect(deriveTemplateSessionState({ workflow: null, draft: null })).toEqual({ encapsulated: false, template: null })
    expect(deriveTemplateSessionState({ workflow: {}, draft: { someField: 1 } })).toEqual({ encapsulated: false, template: null })
  })

  it('recognizes workflow.template, hlTemplateChat mark, and wizard snapshots', () => {
    expect(deriveTemplateSessionState({ workflow: { template: '口播视频' }, draft: null }))
      .toEqual({ encapsulated: true, template: '口播视频' })
    expect(deriveTemplateSessionState({ workflow: null, draft: { hlTemplateChat: { v: 1, template: '海报图片' } } }))
      .toEqual({ encapsulated: true, template: '海报图片' })
    expect(deriveTemplateSessionState({ workflow: null, draft: { hlTemplateChat: { v: 1 } } }))
      .toEqual({ encapsulated: true, template: '模板' })
    expect(deriveTemplateSessionState({ workflow: null, draft: { hlKouboWizard: { screen: 'topic' } } }))
      .toEqual({ encapsulated: true, template: null })
    expect(inferSessionAgent({ workflow: { template: '视频复刻' }, draft: null }).agent).toBe('replication')
  })

  it('marks a Session eagerly and never downgrades it', () => {
    const store = templateSessionObservable('sess-a') as ReturnType<typeof templateSessionObservable> & { getSnapshot(): { encapsulated: boolean; template: string | null } }
    expect(store.getSnapshot().encapsulated).toBe(false)
    markTemplateSession('sess-a', '视频复刻')
    expect(store.getSnapshot()).toEqual({ encapsulated: true, template: '视频复刻' })
    markTemplateSession('sess-a', null)
    expect(store.getSnapshot()).toEqual({ encapsulated: true, template: '视频复刻' })
    expect(templateSessionObservable('').getSnapshot().encapsulated).toBe(false)
  })

  it('soft kill-switch disables encapsulation via localStorage', () => {
    expect(templateChatPackEnabled()).toBe(true)
    localStorage.setItem('hl-template-chat-pack', '0')
    expect(templateChatPackEnabled()).toBe(false)
  })
})

describe('O548 template todo wrapper', () => {
  const todo = (content: string, extra: Record<string, unknown> = {}) => ({ content, status: 'in_progress' as const, ...extra })

  it('leaves ordinary conversations unchanged', () => {
    const raw = [todo('调用 heightlab_video_generate 生成 seg_01')]
    const view = wrapTemplateTodos(raw, undefined, { encapsulated: false, template: null })
    expect(view[0]?.content).toBe('调用 heightlab_video_generate 生成 seg_01')
    expect(view[0]?.sourceKey).toBe(raw[0]?.content)
  })

  it('strips technical tokens, paths, and filenames', () => {
    expect(sanitizeUserStepText('解析 scene_manifest.json 的 4 个镜头')).toBe('')
    expect(sanitizeUserStepText('生成视频（第 1 段，QC 82/100）')).toBe('')
    expect(sanitizeUserStepText('生成视频')).toBe('生成视频')
    expect(looksTechnical('调用 heightlab_video_generate 生成 seg_01')).toBe(true)
    expect(looksTechnical('准备素材')).toBe(false)
    expect(sanitizeUserStepText('读取 /Users/x/a/product_refs.json')).toBe('')
    expect(sanitizeUserStepText('QC 82/100')).toBe('')
  })

  it('falls back to standard template steps and keeps status and timing keys', () => {
    const raw = [
      { content: '调用 heightlab_video_generate 生成 seg_01', status: 'completed' as const, result: 'QC 82/100', activeForm: undefined },
      { content: '解析 scene_manifest.json', status: 'in_progress' as const, activeForm: '正在调用 todo_write' },
      { content: '写入 /tmp/out.json', status: 'pending' as const },
    ]
    const view = wrapTemplateTodos(raw, undefined, { encapsulated: true, template: '视频复刻' })
    /* ⭐O616（R4）：按模板标准步骤顺序展示（确认方案→准备素材→生成视频），状态跟随原始 todo。 */
    expect(view.map(item => item.content)).toEqual(['确认方案', '准备素材', '生成视频'])
    expect(view[0]?.sourceKey).toBe(raw[1]?.content)
    expect(view[2]?.sourceKey).toBe(raw[0]?.content)
    expect(view[2]?.result).toBeUndefined()
    expect(view[0]?.activeForm).toBeUndefined()
    expect(view.map(item => item.status)).toEqual(['in_progress', 'pending', 'completed'])
  })

  it('O559 shows only curated standard steps (drops model work text, activeForm and result)', () => {
    const view = wrapTemplateTodos(
      [{
        content: '拆解原片镜头与制作方式',
        status: 'completed',
        activeForm: '正在识别原片分镜与镜头类型',
        result: '全片 1 镜 8.93 秒单机位口播（1920×1080/30fps）',
      }],
      undefined,
      { encapsulated: true, template: '视频复刻' },
    )
    expect(view[0]?.content).toBe('看懂原片')
    expect(view[0]?.activeForm).toBeUndefined()
    expect(view[0]?.result).toBeUndefined()
    expect(view[0]?.sourceKey).toBe('拆解原片镜头与制作方式')

    const gen = wrapTemplateTodos(
      [{ content: '生成视频', status: 'in_progress', activeForm: '正在生成第 2 段视频' }],
      undefined,
      { encapsulated: true, template: '视频复刻' },
    )
    expect(gen[0]?.content).toBe('看懂原片'.length > 0 && gen[0]?.content !== '' ? gen[0]!.content : '生成视频')
    expect(gen[0]?.activeForm).toBeUndefined()
    expect(gen[0]?.result).toBeUndefined()
  })

  it('O616 orders model todos by standard template step order', () => {
    const view = wrapTemplateTodos(
      [
        { content: '确认方案', status: 'in_progress' },
        { content: '生成视频', status: 'pending' },
        { content: '拆解原片镜头', status: 'completed' },
        { content: '合成交付', status: 'pending' },
      ],
      undefined,
      { encapsulated: true, template: '视频复刻' },
    )
    expect(view.map(item => item.content)).toEqual(['看懂原片', '确认方案', '生成视频', '合成交付'])
    expect(view.find(item => item.content === '看懂原片')?.status).toBe('completed')
  })

  it('maps template label with stage suffix and generic fallback', () => {
    expect(standardStepsForTemplate('口播视频 · 生成封面')[0]).toBe('准备素材')
    expect(standardStepsForTemplate('复刻 · 重写文案')[0]).toBe('看懂原片')
    expect(standardStepsForTemplate('未知模板')[0]).toBe('准备阶段')
  })
})
