import { describe, expect, it } from 'vitest'
import { canStepForward } from '../src/client/tabs/console/wizardFlow.ts'

describe('O614 导航守卫 canStepForward（顶部箭头不得跳过未到达步）', () => {
  const seq = ['upload', 'analyzeResult', 'trim', 'select', 'specs'] as const

  it('G1 目标步未到达 → 禁止前进（选片屏未保存时不能点箭头跳 select）', () => {
    expect(canStepForward(seq, 2, ['upload', 'analyzeResult', 'trim'])).toBe(false)
  })

  it('G2 目标步已到达（正常保存后/回看后）→ 允许前进', () => {
    expect(canStepForward(seq, 2, ['upload', 'analyzeResult', 'trim', 'select'])).toBe(true)
    expect(canStepForward(seq, 0, ['upload', 'analyzeResult'])).toBe(true)
  })

  it('G3 最后一步/非法下标 → false；未传 reached 保持旧行为（兼容）', () => {
    expect(canStepForward(seq, 4, ['specs'])).toBe(false)
    expect(canStepForward(seq, -1, ['upload'])).toBe(false)
    expect(canStepForward(seq, 9, ['upload'])).toBe(false)
    expect(canStepForward(seq, 2, undefined)).toBe(true)
  })
})
