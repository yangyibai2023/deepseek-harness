// @vitest-environment jsdom
/**
 * ⭐⭐⭐O513 回归（2026-12-16 实锤）：PlanUpgrade 的 2026 早退分支曾插在剩余
 * hooks 之前 → fetch 命中 tiers2026 后早退跳过后续 hooks →「Rendered fewer
 * hooks than expected」（生产 #300 空白）。本测试钉死：2026 目录挂载 +
 * 升级套餐点击后必须渲染出四档卡片（SOLO），防止早退位置回退。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { fireEvent } from '@testing-library/react'
import { PlanCreditsSection } from '../src/client/PlanCreditsSection.tsx'

describe('O513 复现', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  it('mounts with tiers2026 catalog', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo) => {
      if (String(url).includes('consumptions')) {
        return { ok: true, json: async () => ({ items: [], pagination: { page: 1, pageSize: 50, total: 0 }, summary: null }) }
      }
      return { ok: true, json: async () => ({
        plans: {
          tier: 'flagship', tierLabel: '旗舰版', canBuyBooster: false, plan: null,
          buckets: [], latestExpiry: null, boosters: [],
          tiers2026: [{
            id: 'solo', name: '个人版', nameEn: 'SOLO', badge: '入门 OPC', positioning: 'x',
            amount: 899, credits: 899000, imageQuota: '约 3,000 张高清图',
            imageCreditsPerPiece: 300, videoCreditsPerSecond: 300, accounts: '1 个账号',
            teamCollab: false,
            features: ['a'], enterpriseExclusive: [],
            capacity: { images: 3000, videoSeconds: 2997 },
          }],
          boosters2026: [{ id: 'booster-100', name: '加油包 ¥100', amount: 100, displayCredits: 100000, custom: false }],
          coreCapsules2026: ['视频生成'],
        },
      }) }
    }) as unknown as typeof fetch)
    const view = render(<PlanCreditsSection />)
    await vi.waitFor(() => expect(view.container.textContent).toContain('升级套餐'))
    fireEvent.click(view.getByText('升级套餐'))
    await vi.waitFor(() => expect(view.container.textContent).toContain('SOLO'), { timeout: 3000 })
  })
})

describe('O513-UI 1217 纠偏（企业专属/加油包 tab）', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  it('企业版专属含团队共享空间协作，加油包独立 tab 不在个人版出现', async () => {
    const { default: css } = await import('../src/client/PlanUpgrade2026.module.css')
    void css
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        plans: {
          tier: 'flagship', tierLabel: '旗舰版', canBuyBooster: false, plan: null,
          buckets: [], latestExpiry: null, boosters: [],
          tiers2026: [
            {
              id: 'solo', name: '个人版', nameEn: 'SOLO', badge: '入门 OPC', positioning: 'x',
              amount: 899, credits: 899000, imageQuota: '约 3,000 张高清图',
              imageCreditsPerPiece: 300, videoCreditsPerSecond: 300, accounts: '1 个账号',
              teamCollab: false, features: ['a'], enterpriseExclusive: [],
              capacity: { images: 3000, videoSeconds: 2997 },
            },
            {
              id: 'ef', name: '企业旗舰版', nameEn: 'FLAGSHIP', badge: '高频业务团队', positioning: 'y',
              amount: 16800, credits: 16800000, imageQuota: '高清图片生成不限量',
              imageCreditsPerPiece: 0, videoCreditsPerSecond: 50, accounts: '多账号不限量',
              teamCollab: true, features: ['a'],
              enterpriseExclusive: ['团队共享空间协作，成员之间随时交接'],
              capacity: { images: 'unlimited', videoSeconds: 336000 },
            },
          ],
          boosters2026: [{ id: 'booster-100', name: '加油包 ¥100', amount: 100, displayCredits: 100000, custom: false }],
          coreCapsules2026: ['视频生成'],
        },
      }),
    })) as unknown as typeof fetch)
    const view = render(<PlanCreditsSection />)
    await vi.waitFor(() => expect(view.container.textContent).toContain('升级套餐'))
    fireEvent.click(view.getByText('升级套餐'))
    await vi.waitFor(() => expect(view.container.textContent).toContain('SOLO'), { timeout: 3000 })
    // 个人版 tab：不含加油包购买卡（卡片底部说明文字按交接稿保留）
    expect(view.container.textContent).not.toContain('¥100 · 100,000 积分')
    // 切企业版：企业专属框含团队共享空间协作
    fireEvent.click(view.getByText('企业版'))
    await vi.waitFor(() => expect(view.container.textContent).toContain('企业版专属'))
    expect(view.container.textContent).toContain('团队共享空间协作，成员之间随时交接')
    // 切加油包 tab：固定档出现
    fireEvent.click(view.getByText('加油包'))
    await vi.waitFor(() => expect(view.container.textContent).toContain('¥100 · 100,000 积分'))
  })
})
