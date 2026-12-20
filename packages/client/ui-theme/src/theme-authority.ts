/**
 * HeightLab 主题唯一权威读取器（2026-12-20 O607）。
 *
 * 桌面端主题引擎（`@heightlab/dsh-client-theme`）在每次主题生效/切换时把
 * 「实际生效的明暗」写入 `$DSH_HOME/dream-skin.json`：
 *   - `hl.theme.scheme`：`dark` | `light`
 *   - `hl.theme.follow`：`system`（跟随系统，明暗由 OS 决定）| `explicit`
 *
 * 首帧渲染（本插件的 `webserver/index-inject`）与壳层原生外观只读这份文件，
 * 不再各自推断 `ui-theme.preference`（它不承载皮肤/节日主题的解析结果）。
 * 文件缺失或损坏时回退到 Host 持久化的内置偏好（`config.preference`），
 * 再回退到默认白色（`DEFAULT_PREFERENCE`）。
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_PREFERENCE, isThemePreference, type ThemePreference } from './theme-settings.ts'

/** Theme state file name shared with the desktop theme engine. */
export const DREAM_SKIN_STATE_FILE = 'dream-skin.json'

/** Key holding the resolved scheme published by the theme engine. */
export const THEME_SCHEME_KEY = 'hl.theme.scheme'

/** Key holding whether the resolved scheme follows the OS (`system` | `explicit`). */
export const THEME_FOLLOW_KEY = 'hl.theme.follow'

/** Resolve the theme state file path from `$DSH_HOME` (or the default harness home). */
export function dreamSkinStatePath(env: Record<string, string | undefined> = process.env): string {
  const home = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() !== '' ? env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, DREAM_SKIN_STATE_FILE)
}

/**
 * Read the resolved boot preference from the single authority file.
 * @param filePath - Theme state file; defaults to `$DSH_HOME/dream-skin.json`.
 * @returns `light`/`dark`/`system`, or `undefined` when the file has no usable authority.
 */
export function resolveBootPreferenceFromDreamSkin(filePath: string = dreamSkinStatePath()): ThemePreference | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const state = parsed as Record<string, unknown>
    if (state[THEME_FOLLOW_KEY] === 'system') return 'system'
    if (state[THEME_SCHEME_KEY] === 'dark') return 'dark'
    if (state[THEME_SCHEME_KEY] === 'light') return 'light'
  } catch {
    // Missing/corrupt authority file falls through to the durable Host preference.
  }
  return undefined
}

/**
 * Resolve the preference the Host embeds in the index document.
 * @param durablePreference - Host-backed built-in preference (`config.preference`).
 * @param filePath - Theme state file; defaults to `$DSH_HOME/dream-skin.json`.
 * @returns The single authoritative preference for first paint.
 */
export function resolveBootThemePreference(
  durablePreference: ThemePreference,
  filePath: string = dreamSkinStatePath(),
): ThemePreference {
  const authority = resolveBootPreferenceFromDreamSkin(filePath)
  if (authority !== undefined) return authority
  return isThemePreference(durablePreference) ? durablePreference : DEFAULT_PREFERENCE
}
