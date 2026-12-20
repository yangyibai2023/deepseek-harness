/**
 * Theme bootstrap row for the browser's pre-plugin interval. Each index
 * render embeds the current durable built-in preference, font sizes, and
 * font-family lists. Head CSS colors the document canvas before script
 * execution; the body script installs the palette selector and font variables
 * that the client presenters adopt.
 *
 * HeightLab（2026-12-20 O607）：head CSS 同时预置一份最小 `--dsw-alias-*`
 * 回退集（与 design-platform.css 的 alias 层同值），让外壳自有界面（登录门、
 * 启动动画、引导页）在 ui-theme 客户端插件注入正式 token 之前也只用 token
 * 取色——不允许再写 `if (isDark)` 分支或第二套变量。暗色分支挂在
 * `body[data-ds-dark-theme]`（body 脚本同步写入），因此会话内切换主题时
 * 回退集自动跟随属性切换，不会再出现「加载时固化」的样式残留。
 */

import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import {
  DEFAULT_FONT_SIZES, DEFAULT_PREFERENCE, FONT_ROLES, FONT_SIZE_SPECS, fontFamilyVariable, normalizeFontFamily,
  type FontFamilies, type FontSizes, type ThemePreference,
} from './theme-settings.ts'

const LIGHT_BACKGROUND = '#fff'
const DARK_BACKGROUND = '#151517'

/* 最小首帧 token 回退集：取值与 design-platform.css 的 alias 层一致。
 * 正式 token 插件加载后同名 `body` / `body[data-ds-dark-theme]` 规则覆盖。 */
const BOOT_TOKENS_LIGHT = 'body{background-color:#fff;color:rgb(15,17,21);'
  + '--dsw-alias-bg-base:rgb(255,255,255);--dsw-alias-label-primary:rgb(15,17,21);'
  + '--dsw-alias-label-secondary:rgb(97,102,107);--dsw-alias-border-l2:rgba(0,0,0,0.1);'
  + '--dsw-alias-button-primary-fill:rgb(15,17,21);--dsw-alias-label-primary-foreground:rgb(255,255,255)}'
const BOOT_TOKENS_DARK = 'body[data-ds-dark-theme]{background-color:#151517;color:rgb(249,250,251);'
  + '--dsw-alias-bg-base:rgb(21,21,23);--dsw-alias-label-primary:rgb(249,250,251);'
  + '--dsw-alias-label-secondary:rgb(207,211,214);--dsw-alias-border-l2:rgba(255,255,255,0.12);'
  + '--dsw-alias-button-primary-fill:rgb(249,250,251);--dsw-alias-label-primary-foreground:rgb(15,17,21)}'

/** CSS that colors the document canvas before any script executes. */
function bootThemeStyle(preference: ThemePreference): string {
  const light = `:root{color-scheme:light}body{background-color:${LIGHT_BACKGROUND};--dsh-boot-bg:${LIGHT_BACKGROUND}}`
  const dark = `:root{color-scheme:dark}body{background-color:${DARK_BACKGROUND};--dsh-boot-bg:${DARK_BACKGROUND}}`
  const tokens = BOOT_TOKENS_LIGHT + BOOT_TOKENS_DARK
  if (preference === 'light') return light + tokens
  if (preference === 'dark') return dark + tokens
  return `${light}${tokens}@media(prefers-color-scheme:dark){${dark}}`
}

/** Build the body script that installs the palette selector and font variables. */
function bootThemeBodyScript(preference: ThemePreference, fontSizes: FontSizes, fontFamilies: FontFamilies): string {
  const sizes = FONT_ROLES.map(role =>
    `\n  document.body.style.setProperty(${JSON.stringify(FONT_SIZE_SPECS[role].variable)}, ${JSON.stringify(`${fontSizes[role]}px`)})`).join('')
  const families = FONT_ROLES.flatMap((kind) => {
    const list = normalizeFontFamily(fontFamilies[kind])
    return list === '' ? [] : [`\n  document.body.style.setProperty(${JSON.stringify(fontFamilyVariable(kind))}, ${JSON.stringify(list)})`]
  }).join('')
  return `(() => {
  const preference = ${JSON.stringify(preference)}
  const systemDark = preference === 'system'
    && typeof matchMedia !== 'undefined'
    && matchMedia('(prefers-color-scheme: dark)').matches
  const dark = preference === 'dark' || systemDark
  document.documentElement.dataset.dsThemeSource = preference
  document.body.toggleAttribute('data-ds-dark-theme', dark)${sizes}${families}
})()`
}

/**
 * Theme bootstrap rows: head CSS colors the document canvas before
 * first paint, then the body script installs the palette selector and font
 * size and font families before the shell mount and module script.
 * @param preference - Current authoritative preference (theme engine's resolved state).
 * @param fontSizes - Current Host-backed font sizes in px by role.
 * @param fontFamilies - Current Host-backed font lists; each is normalized before embedding.
 * @returns head and body script rows in execution order.
 */
export function bootThemeInjections(
  preference: ThemePreference = DEFAULT_PREFERENCE,
  fontSizes: FontSizes = DEFAULT_FONT_SIZES,
  fontFamilies: FontFamilies = { text: '', code: '', terminal: '' },
): IndexInjection[] {
  return [
    { kind: 'style', text: bootThemeStyle(preference) },
    { kind: 'script', placement: 'body', text: bootThemeBodyScript(preference, fontSizes, fontFamilies) },
  ]
}
