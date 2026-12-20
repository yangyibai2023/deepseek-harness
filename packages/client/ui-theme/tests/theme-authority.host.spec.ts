import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DREAM_SKIN_STATE_FILE,
  THEME_FOLLOW_KEY,
  THEME_SCHEME_KEY,
  dreamSkinStatePath,
  resolveBootPreferenceFromDreamSkin,
  resolveBootThemePreference,
} from '../src/theme-authority.ts'

const dirs: string[] = []
function tempState(state: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'hl-theme-authority-'))
  dirs.push(dir)
  const file = join(dir, DREAM_SKIN_STATE_FILE)
  writeFileSync(file, typeof state === 'string' ? state : JSON.stringify(state))
  return file
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('HeightLab theme authority (dream-skin.json)', () => {
  it('reads explicit dark/light published by the theme engine', () => {
    expect(resolveBootPreferenceFromDreamSkin(tempState({ [THEME_SCHEME_KEY]: 'dark', [THEME_FOLLOW_KEY]: 'explicit' }))).toBe('dark')
    expect(resolveBootPreferenceFromDreamSkin(tempState({ [THEME_SCHEME_KEY]: 'light', [THEME_FOLLOW_KEY]: 'explicit' }))).toBe('light')
  })

  it('reads follow-system authority', () => {
    expect(resolveBootPreferenceFromDreamSkin(tempState({ [THEME_SCHEME_KEY]: 'dark', [THEME_FOLLOW_KEY]: 'system' }))).toBe('system')
  })

  it('falls back to the durable Host preference when the authority file is missing/corrupt', () => {
    const missing = join(tempState({}), 'nope.json')
    expect(resolveBootPreferenceFromDreamSkin(missing)).toBeUndefined()
    expect(resolveBootThemePreference('dark', missing)).toBe('dark')
    expect(resolveBootThemePreference('light', tempState('not json'))).toBe('light')
  })

  it('authority file outranks the durable built-in preference (skin/holiday resolved state)', () => {
    expect(resolveBootThemePreference('light', tempState({ [THEME_SCHEME_KEY]: 'dark', [THEME_FOLLOW_KEY]: 'explicit' }))).toBe('dark')
  })

  it('resolves the state path from DSH_HOME', () => {
    expect(dreamSkinStatePath({ DSH_HOME: '/tmp/x' } as Record<string, string | undefined>)).toBe('/tmp/x/dream-skin.json')
  })
})
