/**
 * HeightLab login gate (0.3.0 overlay). Wraps the real UI: until a valid
 * token exists the app shows the HeightLab login page instead of the DSH UI.
 *
 * Auth: Logto hosted login (email/password). On success the access token is
 * stored in localStorage and pushed to the Host via /hl/auth so the
 * heightlab-host-api routes (balance/recharge) can call the cloud with it.
 *
 * 邀请码（O78，2026-11-20 用户拍板「取消邀请码限制」）：注册/登录均不再需要邀请码。
 */
import { useEffect, useRef, useState } from 'react'
import {
  AUTH_MSG_UNREACHABLE,
  authorizeUrlFromStartResponse,
  classifyLoginError,
  formatLoginDiag,
  hostOAuthResultFromResponse,
  outcomeForHostOAuth,
  outcomeForVerdict,
  pushResultFromAuthResponse,
  safeErrorName,
  verdictFromMeError,
  verdictFromMeStatus,
  verdictFromSessionBody,
  type AuthGateState,
  type HostOAuthResult,
  type HostTokenVerdict,
  type PushTokenToHostResult,
} from './heightlab-auth-verdict.ts'

const TOKEN_KEY = 'heightlab-token'
const REFRESH_TOKEN_KEY = 'heightlab-refresh-token'
const ACCOUNT_TOKEN_KEY = 'heightlab-account-token'
const PKCE_VERIFIER_KEY = 'heightlab-pkce-verifier'
const REDIRECT_URI = `${window.location.origin}/callback`

type AuthState = AuthGateState
type InteractionMode = 'signIn' | 'signUp'

/**
 * Some DSH plugins (e.g. dsh-better-sidebar) mount their chrome directly on
 * document.body, outside the #root React tree, so the login gate alone cannot
 * remove them. Sync a body-level auth marker and hide that body-mounted chrome
 * while signed out — the login page must be the ONLY thing on screen.
 */
const AUTH_CSS_ID = 'heightlab-auth-gate-css'
const AUTH_CSS = `
body[data-hl-auth='out'] [data-dsh-better-sidebar],
body[data-hl-auth='out'] [data-dsh-panel-host] {
  display: none !important;
}
/* HeightLab 2026-09-20（V30b）：登录页质感——参考现代 SaaS 登录页
   （Linear/Vercel 式极简单列）：高按钮大圆角、输入框白底浮起+focus 光晕、
   按钮纵排极简布局。登录卡本身无底色（嵌在页面背景上）。 */
@keyframes hl-auth-fade-up {
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: none; }
}
.hl-auth-btn {
  width: 100%;
  padding: 13px 0;
  border-radius: 12px;
  border: none;
  cursor: pointer;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.02em;
  font-family: inherit;
  transition: opacity 0.15s ease, border-color 0.15s ease, transform 0.15s ease;
}
.hl-auth-btn:active:not(:disabled) { transform: scale(0.985); }
.hl-auth-btn:disabled { opacity: 0.6; cursor: default; }
.hl-auth-btn-primary {
  background: var(--dsw-alias-button-primary-fill, #0f1115);
  color: var(--dsw-alias-label-primary-foreground, #fff);
}
.hl-auth-btn-primary:hover:not(:disabled) { opacity: 0.88; }
.hl-auth-btn-ghost {
  background: transparent;
  color: var(--dsw-alias-label-primary, #111);
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.14));
}
.hl-auth-btn-ghost:hover:not(:disabled) { border-color: var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.32)); }
/* O607：双 logo 纯 CSS 切换（只认主题属性/ token，不做 JS 明暗分支）。 */
.hl-auth-logo-light { display: inline-flex; align-items: center; }
.hl-auth-logo-dark { display: none; align-items: center; }
body[data-ds-dark-theme] .hl-auth-logo-light { display: none; }
body[data-ds-dark-theme] .hl-auth-logo-dark { display: inline-flex; }
`

function ensureAuthCss(): void {
  try {
    if (document.getElementById(AUTH_CSS_ID) === null) {
      const style = document.createElement('style')
      style.id = AUTH_CSS_ID
      style.textContent = AUTH_CSS
      document.head.appendChild(style)
    }
  } catch { /* non-fatal */ }
}

function syncAuthMarker(state: AuthState): void {
  try {
    ensureAuthCss()
    document.body.dataset.hlAuth = state === 'signed-in' ? 'in' : 'out'
  } catch { /* non-fatal */ }
}

// 模块加载即生效（app bundle 在插件挂载前执行）：默认按“未登录”隐藏
// body 级插件 chrome，避免登录页出现侧栏滑入动画；登录校验完成后由
// syncAuthMarker 切换到 in/out。
try {
  ensureAuthCss()
  document.body.dataset.hlAuth = 'out'
} catch { /* non-fatal */ }

/* ⭐O629 二期（1222）：凭据所有权收回宿主——renderer 不再持有/保存/回传 token。
 * 登录：POST /hl/auth/start 拿授权 URL（宿主生成 state+PKCE，verifier 留宿主）→ 跳转 Logto →
 * 回调 POST /hl/auth/callback { code, state } 由宿主换码并建会话，响应只有会话状态（无 token）。
 * 启动：GET /hl/me（不带 Authorization，宿主会话权威）判定四态；旧版本 localStorage 残留
 * 凭据只用于一次性迁移（POST /hl/auth 后立即清除）。 */
function legacyKeysPresent(): boolean {
  try {
    return localStorage.getItem(TOKEN_KEY) !== null
      || localStorage.getItem(REFRESH_TOKEN_KEY) !== null
      || localStorage.getItem(ACCOUNT_TOKEN_KEY) !== null
      || localStorage.getItem(PKCE_VERIFIER_KEY) !== null
  } catch { return false }
}

function clearLegacyStoredCredentials(): void {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(REFRESH_TOKEN_KEY)
    localStorage.removeItem(ACCOUNT_TOKEN_KEY)
    localStorage.removeItem(PKCE_VERIFIER_KEY)
  } catch { /* ignore */ }
}

function readLegacyCredential(): { token: string; refreshToken: string; accountToken: string } | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY) ?? ''
    if (token === '') return null
    return {
      token,
      refreshToken: localStorage.getItem(REFRESH_TOKEN_KEY) ?? '',
      accountToken: localStorage.getItem(ACCOUNT_TOKEN_KEY) ?? '',
    }
  } catch {
    return null
  }
}

/** 宿主是登录态唯一权威：/hl/me 不带任何 token（宿主用自己的会话）。 */
/* ⭐O670（1224 Windows 新用户点登录报「登录服务暂时不可用」实锤）：登录双保险兜底。
 * 0.6.0 及更早版本点登录由前端直接 PKCE 跳 Logto；O629 改为先请求宿主 /hl/auth/start。
 * 一旦该接口在特定机器上返回 4xx/HTML/405，用户会永久卡在登录页（重置登录也无效）。
 * 修法：主接口重试仍失败时，回退到 0.5.x 已验证的纯前端 PKCE 直跳 Logto（跳转本身零接口依赖）；
 * 回调后用 localStorage 里的临时 verifier 换码，并立即把凭据推给宿主 /hl/auth 建会话、删除本地副本
 * （不落持久化 token，保持与 O629 相同的凭据归属）。 */
const LOGTO_PUBLIC_ENDPOINT = 'https://auth.heightlabai.com'
const LOGTO_PUBLIC_APP_ID = 'u3icuh7r31p3jkhrfhjfx'
const FALLBACK_PKCE_KEY = 'hl-fallback-pkce-verifier'

function fallbackRedirectUri(): string {
  try {
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(window.location.origin)) return `${window.location.origin}/callback`
  } catch { /* ignore */ }
  return 'http://127.0.0.1:3080/callback'
}

function localBase64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function startDirectOAuthFallback(mode: InteractionMode): Promise<boolean> {
  try {
    const verifier = localBase64Url(crypto.getRandomValues(new Uint8Array(32)))
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    const challenge = localBase64Url(new Uint8Array(digest))
    localStorage.setItem(FALLBACK_PKCE_KEY, verifier)
    const state = localBase64Url(crypto.getRandomValues(new Uint8Array(16)))
    const params = new URLSearchParams({
      client_id: LOGTO_PUBLIC_APP_ID,
      redirect_uri: fallbackRedirectUri(),
      response_type: 'code',
      scope: 'openid profile email offline_access',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      interaction_mode: mode,
      prompt: 'login',
    })
    window.location.href = `${LOGTO_PUBLIC_ENDPOINT}/oidc/auth?${params.toString()}`
    return true
  } catch {
    return false
  }
}

/** 前端兜底回调：把 code + 临时 verifier 交给同源宿主 /hl/auth/exchange 服务端换码并建会话
 * （避开 Logto /oidc/token 无 CORS 头的浏览器限制；token 不经前端，换码后删临时 verifier）。 */
async function completeFallbackOAuth(code: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const verifier = localStorage.getItem(FALLBACK_PKCE_KEY) ?? ''
    if (!verifier) return { ok: false }
    const res = await Promise.race([
      fetch('/hl/auth/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, codeVerifier: verifier, redirectUri: fallbackRedirectUri() }),
      }),
      new Promise<Response>((_resolve, reject) => {
        window.setTimeout(() => reject(new Error('fallback exchange timeout')), 16_000)
      }),
    ])
    const data = (await res.json().catch(() => null)) as { ok?: unknown; message?: unknown } | null
    try { localStorage.removeItem(FALLBACK_PKCE_KEY) } catch { /* ignore */ }
    if (!res.ok || data?.ok !== true) {
      const msg = typeof data?.message === 'string' && data.message ? data.message : '登录授权未完成，请重新点击登录。'
      return { ok: false, message: msg }
    }
    return { ok: true }
  } catch {
    return { ok: false, message: '登录网络异常，请稍后重试。' }
  }
}

async function hostSessionVerdict(): Promise<HostTokenVerdict> {
  try {
    const res = await Promise.race([
      fetch('/hl/me', { cache: 'no-store' }),
      new Promise<never>((_resolve, reject) => {
        window.setTimeout(() => reject(new Error('me timeout')), 8_000)
      }),
    ])
    const byStatus = verdictFromMeStatus(res.status)
    if (byStatus !== null) return byStatus
    const body = (await res.json().catch(() => null)) as { ok?: unknown; userId?: unknown } | null
    return verdictFromSessionBody(body)
  } catch {
    console.warn('[hl/auth] hostSession unreachable', formatLoginDiag(classifyLoginError({ stage: 'me', verdict: 'unreachable', status: 0 })))
    return verdictFromMeError()
  }
}

/** 让宿主生成 state + PKCE 并返回 Logto 授权 URL（renderer 不持有 verifier）。 */
async function startHostOAuth(mode: InteractionMode): Promise<{ ok: true; url: string } | { ok: false; message: string; status: number }> {
  try {
    const res = await Promise.race([
      fetch('/hl/auth/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode, redirectUri: REDIRECT_URI }),
      }),
      new Promise<Response>((_resolve, reject) => { window.setTimeout(() => reject(new Error('start timeout')), 8_000) }),
    ])
    const data = (await res.json().catch(() => null)) as { ok?: unknown; url?: unknown } | null
    const url = authorizeUrlFromStartResponse(res.ok, data)
    if (url === null) {
      console.warn('[hl/auth] oauth start failed', formatLoginDiag(classifyLoginError({ stage: 'auth', ok: false, status: res.status })))
      return { ok: false, status: res.status, message: res.status >= 500 ? AUTH_MSG_UNREACHABLE : '登录服务暂时不可用，请稍后重试。' }
    }
    return { ok: true, url }
  } catch (error) {
    console.warn('[hl/auth] oauth start network error', formatLoginDiag(classifyLoginError({ stage: 'auth', ok: false, status: 0 })), 'error=' + safeErrorName(error))
    return { ok: false, status: 0, message: '网络异常，请稍后重试' }
  }
}

/** 主通道重试 1 次仍失败 → 自动回退纯前端 PKCE 直跳（不再让用户卡死在这句红字）。 */
async function startLoginWithFallback(mode: InteractionMode): Promise<{ ok: boolean; message?: string }> {
  const first = await startHostOAuth(mode)
  if (first.ok) { window.location.href = first.url; return { ok: true } }
  await new Promise<void>((resolve) => { window.setTimeout(resolve, 800) })
  const second = await startHostOAuth(mode)
  if (second.ok) { window.location.href = second.url; return { ok: true } }
  const fallbackOk = await startDirectOAuthFallback(mode)
  if (fallbackOk) return { ok: true }
  return { ok: false, message: first.message }
}

/** 回调换码由宿主完成：renderer 只提交 code/state，拿回会话状态（不含 token）。 */
async function completeHostOAuth(code: string, state: string): Promise<HostOAuthResult> {
  try {
    const res = await Promise.race([
      fetch('/hl/auth/callback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, state }),
      }),
      new Promise<never>((_resolve, reject) => {
        window.setTimeout(() => reject(new Error('callback timeout')), 11_000)
      }),
    ])
    const data = (await res.json().catch(() => null)) as { ok?: unknown; error?: unknown; retryable?: unknown } | null
    const result = hostOAuthResultFromResponse(res.ok, res.status, data)
    if (!result.ok) {
      console.warn('[hl/auth] oauth callback failed', formatLoginDiag(classifyLoginError({ stage: 'exchange', ok: false, status: res.status })))
    }
    return result
  } catch (error) {
    console.warn('[hl/auth] oauth callback network error', formatLoginDiag(classifyLoginError({ stage: 'exchange', ok: false, status: 0 })), 'error=' + safeErrorName(error))
    return { ok: false, status: 0, error: 'LOGIN_UNREACHABLE', retryable: true }
  }
}

/** 旧版本（≤0.6.0）localStorage 残留凭据一次性迁移进宿主；成功后立即删除本地副本。 */
async function migrateLegacyCredential(): Promise<PushTokenToHostResult | null> {
  const legacy = readLegacyCredential()
  if (legacy === null) return null
  try {
    const res = await fetch('/hl/auth', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: legacy.token,
        refreshToken: legacy.refreshToken || undefined,
        accountToken: legacy.accountToken || undefined,
      }),
    })
    const data = (await res.json().catch(() => null)) as { ok?: unknown; restartExpected?: unknown } | null
    const result = pushResultFromAuthResponse(res.ok, res.status, data)
    if (!result.ok) {
      console.warn('[hl/auth] legacy migrate failed', formatLoginDiag(classifyLoginError({ stage: 'auth', ok: false, status: res.status })))
      if (result.status === 400 || result.status === 401 || result.status === 403) clearLegacyStoredCredentials()
    } else {
      clearLegacyStoredCredentials()
    }
    return result
  } catch (error) {
    console.warn('[hl/auth] legacy migrate network error', formatLoginDiag(classifyLoginError({ stage: 'auth', ok: false, status: 0 })), 'error=' + safeErrorName(error))
    return { ok: false, status: 0, restartExpected: false }
  }
}

/** 仅开发测试（dev mock）：把合成 JWT 交给宿主建 dev 会话，不落 localStorage。 */
async function devMockSignIn(token: string): Promise<boolean> {
  try {
    const res = await fetch('/hl/auth', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    })
    const data = (await res.json().catch(() => null)) as { ok?: unknown } | null
    return pushResultFromAuthResponse(res.ok, res.status, data).ok
  } catch {
    return false
  }
}

/**
 * HeightLab 2026-09-11：等待本地宿主就绪。
 *
 * 干净机器首次启动时宿主需先完成 provision 才能注册 `/hl/*` 路由；
 * 此前若过早提交，请求会落到静态页回退（返回 HTML），前端只能给出
 * 含糊的"邀请码校验失败"。这里显式探测 `/hl/app-info`，未就绪时给出
 * 明确提示并让用户稍候，避免把产品初始化过程误报成"邀请码无效"。
 * @param timeoutMs - 探测上限（毫秒）。
 * @returns 宿主是否在超时内就绪。
 */
async function waitForHostReady(timeoutMs = 15_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const res = await fetch('/hl/app-info', { cache: 'no-store' })
      if (res.ok) return true
    } catch { /* 宿主尚未监听，继续等 */ }
    if (Date.now() >= deadline) return false
    await new Promise<void>((resolve) => { window.setTimeout(resolve, 400) })
  }
}

/* ⭐O607（2026-12-20）：登录页明暗只消费 `--dsw-alias-*` token 与
 * `body[data-ds-dark-theme]`（由 Host boot 脚本/主题 presenter 按唯一权威
 * dream-skin.json 写入）；不再有第二套 `--hl-boot-*` 变量或 JS 明暗分支。 */
const pageStyle: React.CSSProperties = {
  minHeight: '100vh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'var(--dsw-alias-bg-base, var(--dsh-boot-bg, #ffffff))',
  color: 'var(--dsw-alias-label-primary, #111)',
}

// HeightLab 2026-09-20（V30）：登录卡去白底/阴影/圆角——直接嵌在页面背景上；
// 质感靠排版与按钮层级（黑主按钮+幽灵副按钮）+ 进场淡入上移（见 AUTH_CSS）。
const cardStyle: React.CSSProperties = {
  width: 'min(380px, calc(100vw - 48px))',
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
  textAlign: 'center',
  animation: 'hl-auth-fade-up 0.45s cubic-bezier(0.22, 1, 0.36, 1) both',
}


const errorStyle: React.CSSProperties = {
  fontSize: 12,
  lineHeight: '18px',
  color: 'var(--dsw-alias-state-error-primary, #ec1313)',
  textAlign: 'left',
}

export function HeightLabLoginPage({ initialError }: { initialError?: string | null }) {
  const [devMode, setDevMode] = useState(false)
  const [error, setError] = useState<string | null>(initialError ?? null)
  const [busy, setBusy] = useState(false)
  /* 2026-11-05（0.5.5 用户实测「登录页 logo 破图」）：
   * 宿主重启窗口内 /heightlab-logo.png 可能瞬时失败 → <img> 画成问号。
   * logoRetried：已重试过一次；logoBroken：两次都失败 → 用内联 SVG 顶上；
   * logoNonce：改 src 触发重新请求（绕开缓存里的失败结果）。 */
  const [logoRetried, setLogoRetried] = useState(false)
  const [logoBroken, setLogoBroken] = useState(false)
  const [logoNonce, setLogoNonce] = useState(0)

  useEffect(() => {
    fetch('/hl/dev-mode')
      .then(r => r.json())
      .then((data) => { if (data?.ok && data.dev) setDevMode(true) })
      .catch(() => { /* default: production login only */ })
  }, [])

  // 诊断触发（仅测试用）：URL 带 hl_auto_login=1 时 1.5s 后自动点登录，
  // 用于复现/验证“登录跳转后空白”的完整链路；正式流程不受影响。
  useEffect(() => {
    let auto = false
    try { auto = sessionStorage.getItem('hl-auto-login') === '1' } catch { /* 忽略 */ }
    if (!auto) return
    const timer = window.setTimeout(() => { void startLogin() }, 1200)
    return () => {
      window.clearTimeout(timer)
      try { sessionStorage.removeItem('hl-auto-login') } catch { /* 忽略 */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const startRegister = async () => {
    /* O78：注册不再校验邀请码——服务端已恒放行。
     * O629 二期：授权 URL 由宿主生成（state+PKCE 在宿主），renderer 不接触凭据。 */
    setBusy(true)
    setError(null)
    try {
      if (!(await waitForHostReady())) {
        // 宿主暂未就绪也允许前端 PKCE 兜底跳转（跳转本身不依赖宿主接口）
        if (await startDirectOAuthFallback('signUp')) return
        setError('服务正在初始化，请稍候几秒后重试')
        return
      }
      const started = await startLoginWithFallback('signUp')
      if (!started.ok) setError(started.message ?? '登录服务暂时不可用，请稍后重试')
    } finally {
      setBusy(false)
    }
  }


  const startLogin = async () => {
    setError(null)
    setBusy(true)
    try {
      const started = await startLoginWithFallback('signIn')
      if (!started.ok) setError(started.message ?? '登录服务暂时不可用，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  /* ⭐O670b（1224 用户指出「登录不上怎么自动更新」实锤）：自动更新定时器挂在主界面设置模块，
   * 登录前不运行 → 卡在登录页的人收不到自动更新。登录页提供免登录「检查更新」入口：
   * 直接调壳已有 hl_check_update / hl_install_update（下载验签安装成功后由 Rust 自动重启）。 */
  const [updText, setUpdText] = useState<string | null>(null)
  const [updBusy, setUpdBusy] = useState(false)
  const [updAvailable, setUpdAvailable] = useState(false)

  const runUpdateCheckOrInstall = async (): Promise<void> => {
    const w = window as unknown as {
      __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: unknown) => Promise<unknown> }
      __TAURI__?: { core?: { invoke?: (cmd: string, args?: unknown) => Promise<unknown> }; event?: { listen?: (e: string, cb: (ev: { payload?: unknown }) => void) => Promise<unknown> } }
    }
    const invoke = w.__TAURI_INTERNALS__?.invoke ?? w.__TAURI__?.core?.invoke
    if (!invoke) { setUpdText('请在桌面应用内使用在线更新'); return }
    if (updBusy) return
    setUpdBusy(true)
    try {
      if (!updAvailable) {
        setUpdText('正在检查更新…')
        const info = (await invoke('hl_check_update')) as { version?: string } | null
        if (!info || !info.version) { setUpdText('当前已是最新版本'); return }
        setUpdAvailable(true)
        setUpdText(`发现新版本，点击立即更新`)
        return
      }
      setUpdText('正在下载更新，完成后自动重启…')
      const listen = w.__TAURI__?.event?.listen
      if (listen) {
        let downloaded = 0
        let total: number | null = null
        await listen('hl://update-progress', (ev: { payload?: unknown }) => {
          const p = ev?.payload as { chunkLength?: number; contentLength?: number | null; done?: boolean } | undefined
          if (p && p.done === true) { setUpdText('下载完成，正在安装并重启…'); return }
          if (p && typeof p.chunkLength === 'number') downloaded += p.chunkLength
          if (p && p.contentLength != null) total = p.contentLength
          if (total && total > 0) setUpdText('正在下载更新 ' + String(Math.min(99, Math.round((downloaded / total) * 100))) + '%…')
        })
      }
      await invoke('hl_install_update')
      setUpdText('更新已下载，正在安装并重启…')
    } catch {
      setUpdText('更新暂时无法完成，请稍后重试')
    } finally {
      setUpdBusy(false)
    }
  }

  const handleLogoError = (): void => {
    if (logoRetried) { setLogoBroken(true); return }
    setLogoRetried(true)
    // 换 key + 加 cache-busting 查询串，强制重新请求一次。
    setLogoNonce(n => n + 1)
  }

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        {/* HeightLab：登录页品牌区 = 原图 logo + 品牌名。V30 删老标语
            「一句话，启动你的营销引擎」（与官网 v2 口径不符，宪法铁律 19）。 */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, marginBottom: 32 }}>
          {/* HeightLab 2026-08-26：黑色胶囊 PNG（透明底），已随 build:web
              进 public→dist，不再依赖运行时拷贝；内联 potrace SVG 会把
              负形底色画成黑方块，弃用。
              2026-11-05（0.5.5 用户实测「登录页 logo 破图」）：宿主重启窗口内
              该 PNG 可能请求失败/未就绪 —— <img> 会画成破图问号且**永久**留着
              （原实现没有 onError 兜底）。这里加两级自愈：
                ① 首次失败 → 加时间戳重试一次（绕开重启期间的瞬时 5xx）；
                ② 二次仍失败 → 换成**内联 SVG**（零请求，绝不破图）。
              两道兜底都只是把"错误图标"换成"正确品牌图形"，不影响任何逻辑。 */}
          {!logoBroken && (
            <>
              <span className="hl-auth-logo-light">
                <img
                  key={`logo-light-${logoNonce}`}
                  src={logoNonce === 0 ? '/heightlab-logo.png' : `/heightlab-logo.png?r=${logoNonce}`}
                  alt=""
                  width={42}
                  height={42}
                  style={{ display: 'block', userSelect: 'none', objectFit: 'contain' }}
                  onError={handleLogoError}
                />
              </span>
              <span className="hl-auth-logo-dark">
                <img
                  key={`logo-dark-${logoNonce}`}
                  src={logoNonce === 0 ? '/heightlab-logo-white.png' : `/heightlab-logo-white.png?r=${logoNonce}`}
                  alt=""
                  width={42}
                  height={42}
                  style={{ display: 'block', userSelect: 'none', objectFit: 'contain' }}
                  onError={handleLogoError}
                />
              </span>
            </>
          )}
          {logoBroken && (
            <svg width={42} height={42} viewBox="0 0 64 64" fill="none" aria-hidden="true"
              style={{ display: 'block', color: 'var(--dsw-alias-label-primary)' }}>
              <rect x="8" y="20" width="48" height="24" rx="12" fill="currentColor" />
              <ellipse cx="32" cy="32" rx="28" ry="14" stroke="currentColor" strokeWidth="2"
                fill="none" transform="rotate(-30 32 32)" />
              <circle cx="44" cy="26" r="3" fill="var(--dsw-alias-bg-base)" opacity="0.3" />
            </svg>
          )}
          <span style={{ fontSize: 28, fontWeight: 700, letterSpacing: '0.2px' }}>HeightLab</span>
        </div>

        <button
          type="button"
          className="hl-auth-btn hl-auth-btn-primary"
          disabled={busy}
          onClick={() => void startLogin()}
        >
          登录
        </button>
        <button
          type="button"
          className="hl-auth-btn hl-auth-btn-ghost"
          disabled={busy}
          onClick={() => void startRegister()}
        >
          注册新账号
        </button>

        {error && (
          <>
            <div role="alert" style={{ ...errorStyle, textAlign: 'center' }}>{error}</div>
            {/* O629：网络/登录服务不可达时给出明确「重试」入口（保留本地凭据重跑校验，
                不要求用户重新走一遍登录；也不假装已登录）。 */}
            <button
              type="button"
              className="hl-auth-btn hl-auth-btn-ghost"
              disabled={busy}
              onClick={() => { window.location.reload() }}
            >
              重试
            </button>
            {/* O629：「重置登录」= 只清本机残留凭据（token/refresh/account/PKCE）再重载，
                不动 Logto SSO 会话；凭据损坏/换账号排查时用（对照 MiniMax 登录页 escape hatch）。 */}
            <button
              type="button"
              className="hl-auth-btn hl-auth-btn-ghost"
              disabled={busy}
              onClick={() => {
                void (async () => {
                  setError(null)
                  try { await fetch('/hl/signout', { method: 'POST' }) } catch { /* 清本地仍继续 */ }
                  clearLegacyStoredCredentials()
                  window.location.reload()
                })()
              }}
            >
              重置登录
            </button>
          </>
        )}


        {/* O670b：登录前可自助检查/安装更新（卡在登录页时用户能自救升级） */}
        <div style={{ marginTop: 10, fontSize: 12, textAlign: 'center', color: 'var(--dsw-alias-label-tertiary, #888)' }}>
          <button
            type="button"
            onClick={() => { void runUpdateCheckOrInstall() }}
            disabled={updBusy}
            style={{ background: 'none', border: 'none', padding: '6px 10px', fontSize: 12, cursor: updBusy ? 'default' : 'pointer', color: updAvailable ? 'var(--dsw-alias-label-primary, #111)' : 'var(--dsw-alias-label-tertiary, #888)', textDecoration: updAvailable ? 'underline' : 'none', fontWeight: updAvailable ? 600 : 400 }}
          >
            {updText ?? '检查更新'}
          </button>
        </div>

        {devMode && (
          <button
            type="button"
            className="hl-auth-btn hl-auth-btn-ghost"
            onClick={() => {
              /* O134 十六轮（2026-11-28）：mock 直进改发 **JWT 形态**（sub=
               * hl-e2e-dev，exp 90 天）——hostAcceptsToken 要求 JWT+sub 与
               * /hl/me 回显匹配，纯字符串 'hl-local-mock-token' 会被登录门
               * 判 invalid 清掉（实锤：seed 移除后点 mock 按钮必回登录页）。
               * 与宿主 parseDevMockToken 的 JWT 分支（sub 前缀 hl-e2e-）配对。 */
              const b64url = (o: object): string =>
                btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
              const now = Math.floor(Date.now() / 1000)
              const mockJwt = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ sub: 'hl-e2e-dev', iat: now, exp: now + 90 * 24 * 3600 })}.dev-mock`
              void (async () => {
                if (await devMockSignIn(mockJwt)) window.location.reload()
                else setError('开发测试登录失败，请重试')
              })()
            }}
          >
            直接进入（开发测试）
          </button>
        )}
      </div>
    </div>
  )
}

export function HeightLabAuthGate({
  onReady,
}: {
  onReady: (next: Exclude<AuthGateState, 'checking'>, errorMessage?: string) => void
}) {
  const [state, setState] = useState<AuthState>('checking')
  const resolvedRef = useRef(false)

  useEffect(() => { syncAuthMarker(state) }, [state])

  useEffect(() => {
    // L5（0.5.7 死标记清理）：hl-post-login-reload 全仓只剩此一处 remove——
    // set/get 早已不存在，纯化石，删除。
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const state = params.get('state')
    // 诊断触发：URL 带 hl_auto_login=1 时先存 sessionStorage（登录页挂载前
    // 参数会被 replaceState 剥掉），供登录页自动点登录复现完整链路。
    if (params.get('hl_auto_login') === '1') {
      try { sessionStorage.setItem('hl-auto-login', '1') } catch { /* 忽略 */ }
    }
    // 看门狗：无论校验链路（/hl/me、换码、绑定）发生什么，12s 内必须
    // 出结果，否则按未登录落到登录页——商业版绝不允许永久卡在粒子页。
    let resolved = false
    let watchdog = 0
    const finish = (next: AuthState, errorMessage?: string) => {
      if (resolvedRef.current) return
      resolvedRef.current = true
      resolved = true
      window.clearTimeout(watchdog)
      setState(next)
      syncAuthMarker(next)
      if (next === 'signed-in') onReady('signed-in')
      else if (next === 'unreachable') onReady('unreachable', errorMessage)
      else onReady('signed-out', errorMessage)
    }
    const stripCallbackUrl = (): void => {
      try {
        window.history.replaceState({}, '', window.location.pathname)
      } catch { /* ignore */ }
    }
    void (async () => {
      try {
        if (code) {
          /* O670：前端兜底跳转回来的回调（本地有临时 verifier）→ 走前端换码 + /hl/auth 推送建会话。 */
          let hasFallbackVerifier = false
          try { hasFallbackVerifier = Boolean(localStorage.getItem(FALLBACK_PKCE_KEY)) } catch { /* ignore */ }
          if (hasFallbackVerifier) {
            const fb = await completeFallbackOAuth(code)
            stripCallbackUrl()
            if (fb.ok) { clearLegacyStoredCredentials(); finish('signed-in'); return }
            finish('signed-out', fb.message)
            return
          }
          /* O629 二期：回调只交 code/state 给宿主，由宿主换码并建立会话（renderer 无 token）。 */
          console.log('[hl/auth] host oauth callback start')
          let result = await completeHostOAuth(code, state ?? '')
          if (!result.ok && (result.error === 'OAUTH_STATE_LOST' || result.status === 409)) {
            // 宿主重启/代次丢失导致 pending 不存在时，若本地有临时 verifier 也允许回退
            const fb = await completeFallbackOAuth(code)
            if (fb.ok) {
              stripCallbackUrl()
              clearLegacyStoredCredentials()
              finish('signed-in')
              return
            }
          }
          stripCallbackUrl()
          const outcome = outcomeForHostOAuth(result)
          console.log('[hl/auth] host oauth callback result', formatLoginDiag(classifyLoginError({ stage: 'exchange', ok: result.ok, status: result.status })))
          if (outcome.state === 'signed-in') {
            if (legacyKeysPresent()) clearLegacyStoredCredentials()
            finish('signed-in')
            return
          }
          finish(outcome.state, outcome.message)
          return
        }
        /* 启动：宿主会话是唯一权威（/hl/me 不带凭据）。 */
        const verdict = await hostSessionVerdict()
        if (verdict === 'ok') {
          if (legacyKeysPresent()) clearLegacyStoredCredentials()
          stripCallbackUrl()
          finish('signed-in')
          return
        }
        if (verdict === 'unreachable') {
          /* 网络/宿主持久会话验签不可达：不误判登出、不清遗留凭据，可重试。 */
          stripCallbackUrl()
          const outcome = outcomeForVerdict('unreachable')
          finish(outcome.state, outcome.message)
          return
        }
        /* 宿主无会话（invalid）：仅当旧版本 localStorage 仍有凭据时做一次性迁移，
         * 成功后立即清本地副本——此后 renderer 不再持有任何凭据。 */
        const migrated = await migrateLegacyCredential()
        stripCallbackUrl()
        if (migrated !== null) {
          const outcome = outcomeForVerdict('ok', migrated)
          finish(outcome.state, outcome.message)
          return
        }
        finish('signed-out')
      } catch (error) {
        console.warn('[hl/auth] auth gate failed', formatLoginDiag(classifyLoginError({ stage: 'gate', ok: false })), 'error=' + safeErrorName(error))
        stripCallbackUrl()
        finish('unreachable', '登录校验暂时失败，请检查网络后重试。')
      }
    })()
    watchdog = window.setTimeout(() => {
      if (!resolved) finish('unreachable', '登录状态校验超时，请检查网络后重试')
    }, 12_000)
    return () => window.clearTimeout(watchdog)
  }, [onReady])

  // 动画由 AppRoot 统一挂载；这里只负责登录校验并回报结果。
  return null
}
