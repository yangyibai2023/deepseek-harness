/**
 * O549: hub pages (更多能力/资产空间…) never receive automatic right-sidebar opens.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { autoOpenAllowedOnCurrentPage, isHubPageShowing } from '../src/client/hub-guard.ts'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const stubDocument = (hlHub: string | undefined): void => {
  vi.stubGlobal('document', { body: { dataset: hlHub === undefined ? {} : { hlHub } } })
}

describe('O549 hub-page rightbar auto-open guard', () => {
  it('reports whether a hub page is showing', () => {
    stubDocument('1')
    expect(isHubPageShowing()).toBe(true)
    stubDocument('0')
    expect(isHubPageShowing()).toBe(false)
    stubDocument(undefined)
    expect(isHubPageShowing()).toBe(false)
  })

  it('forbids automatic opens on a hub page but allows explicit overHub opens', () => {
    stubDocument('1')
    expect(autoOpenAllowedOnCurrentPage()).toBe(false)
    expect(autoOpenAllowedOnCurrentPage(true)).toBe(true)
    stubDocument('0')
    expect(autoOpenAllowedOnCurrentPage()).toBe(true)
  })

  it('fails open only when document is unavailable', () => {
    vi.stubGlobal('document', undefined)
    expect(isHubPageShowing()).toBe(false)
    expect(autoOpenAllowedOnCurrentPage()).toBe(true)
  })
})
