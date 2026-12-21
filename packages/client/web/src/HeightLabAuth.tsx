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
  classifyLoginError,
  formatLoginDiag,
  isStaleLoginGeneration,
  outcomeForVerdict,
  pushResultFromAuthResponse,
  safeErrorName,
  verdictFromMeBody,
  verdictFromMeError,
  verdictFromMeStatus,
  type AuthGateState,
  type HostTokenVerdict,
  type PushTokenToHostResult,
} from './heightlab-auth-verdict.ts'

const LOGTO_ENDPOINT = 'https://auth.heightlabai.com'
const LOGTO_APP_ID = 'u3icuh7r31p3jkhrfhjfx'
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

function storedToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY) } catch { return null }
}

function setStoredToken(token: string): void {
  try { localStorage.setItem(TOKEN_KEY, token) } catch { /* ignore */ }
}

function storedRefreshToken(): string | null {
  try { return localStorage.getItem(REFRESH_TOKEN_KEY) } catch { return null }
}

function setStoredRefreshToken(token: string): void {
  try { localStorage.setItem(REFRESH_TOKEN_KEY, token) } catch { /* ignore */ }
}

function storedAccountToken(): string | null {
  try { return localStorage.getItem(ACCOUNT_TOKEN_KEY) } catch { return null }
}

function setStoredAccountToken(token: string): void {
  try { localStorage.setItem(ACCOUNT_TOKEN_KEY, token) } catch { /* ignore */ }
}

/* O629 二期地基：本次页面生命周期内已见的最大宿主会话代数（判断陈旧响应）。 */
let lastSeenLoginGeneration: number | null = null

async function pushTokenToHost(token: string, refreshToken?: string, accountToken?: string): Promise<PushTokenToHostResult> {
  try {
    const res = await fetch('/hl/auth', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token,
        refreshToken: refreshToken || undefined,
        accountToken: accountToken || undefined,
      }),
    })
    const data = (await res.json().catch(() => null)) as {
      ok?: unknown
      refreshToken?: unknown
      restartExpected?: unknown
      generation?: unknown
      error?: unknown
    } | null
    /* O103（2026-11-27）：宿主可能已在后台轮换 refresh token（浏览器副本
     * 陈旧）；/hl/auth 响应回传宿主最终采用的 refresh，此处同步
     * localStorage——双源收敛到宿主单源，下次重推不再是旧的。 */
    /* O629 二期地基：宿主会话代数单调——晚到的旧代数响应不得覆盖更新的 refresh。 */
    const hostGeneration = typeof data?.generation === 'number' ? data.generation : null
    const staleGeneration = hostGeneration !== null && isStaleLoginGeneration(lastSeenLoginGeneration, hostGeneration)
    if (hostGeneration !== null && !staleGeneration) lastSeenLoginGeneration = hostGeneration
    if (!staleGeneration && typeof data?.refreshToken === 'string' && data.refreshToken !== '') {
      if (data.refreshToken !== storedRefreshToken()) setStoredRefreshToken(data.refreshToken)
    }
    // O626/O629：以前只取 restartExpected 吞掉非 2xx / ok:false → 本地有 token、
    // 宿主无会话，主界面假登录。现在必须 res.ok 且 data.ok===true 才算宿主已建会话。
    const result = pushResultFromAuthResponse(res.ok, res.status, data)
    if (!result.ok) {
      /* O629 日志白名单：只记分类/状态码，不记 data.error 原文（可能含服务端细节）。 */
      console.warn('[hl/auth] pushTokenToHost failed', formatLoginDiag(classifyLoginError({ stage: 'auth', ok: false, status: res.status })))
    }
    return result
  } catch (error) {
    console.warn('[hl/auth] pushTokenToHost network error', formatLoginDiag(classifyLoginError({ stage: 'auth', ok: false, status: 0 })), 'error=' + safeErrorName(error))
    return { ok: false, status: 0, restartExpected: false }
  }
}

/** Ask the Host to validate the credential; only a valid login passes. */
/** 从 JWT 里取 sub（仅解码 payload，不验签——验签由宿主/网关负责）。 */
function jwtSub(token: string): string | null {
  try {
    const part = token.split('.')[1]
    if (part === undefined || part === '') return null
    const padded = part.replace(/-/g, '+').replace(/_/g, '/')
    const json = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
    const payload = JSON.parse(json) as { sub?: unknown }
    return typeof payload.sub === 'string' && payload.sub !== '' ? payload.sub : null
  } catch {
    return null
  }
}

/* O111（2026-11-27）：三态判定——'unreachable'（宿主 503 LOGIN_UNREACHABLE，
 * JWKS 取不到=离线/认证服务不可达）与 'invalid'（真过期/伪造）必须区分：
 * 旧二态实现把离线也判 false → 登录门清掉本地 token → 用户被登出且离线
 * 重登也失败（「登录已过期」文案还是错的）。unreachable 保留凭据。 */
/* 2026-12-22 O626/O629：三态判定收口到 heightlab-auth-verdict.ts（纯函数）——
 * 旧实现在网络错误/超时时返回 'invalid'，会把「离线」当「凭据过期」清掉登录态。 */
async function hostAcceptsToken(token: string): Promise<HostTokenVerdict> {
  try {
    const res = await Promise.race([
      // 2026-11-02 修复（未登录可直接进软件的 BUG）：
      // 原实现只看 res.ok。但 /hl/me 是宿主路由，它返回的是**宿主当前会话**，
      // 与前端传入的 token 无关——只要宿主有会话，假 token 也返回 200
      // （实测：Bearer invalid-fake-token-xxx → 200）。于是前端把过期/伪造的
      // 本地 token 当成有效，直接放行进主界面 = 未登录也能用。
      // 现在必须**回显的 userId 与本地 token 的 sub 一致**才算通过。
      fetch('/hl/me', {
        headers: { authorization: `Bearer ${token}` },
      }),
      new Promise<never>((_resolve, reject) => {
        // 校验请求挂起时不能让登录门永远停在 checking（卡粒子）：8s 后按
        // 不可达处理（verdictFromMeError → unreachable），保留本地凭据、落登录页可重试。
        window.setTimeout(() => reject(new Error('me timeout')), 8_000)
      }),
    ])
    const byStatus = verdictFromMeStatus(res.status)
    if (byStatus !== null) return byStatus
    // token 自校验：解析 JWT payload 的 sub，与 /hl/me 回显的 userId 比对。
    // 拿不到 payload 或对不上 → 视为无效（宁可让用户重登，也不放行）。
    const body = (await res.json().catch(() => null)) as { userId?: string } | null
    return verdictFromMeBody(jwtSub(token), body)
  } catch {
    /* O626/O629：网络错误/8s 超时按 unreachable 处理（保留本地 token，可重试）；
     * 旧实现返回 'invalid' → 离线被误判登录过期并清凭据。 */
    console.warn('[hl/auth] hostAcceptsToken unreachable', formatLoginDiag(classifyLoginError({ stage: 'me', verdict: 'unreachable', status: 0 })))
    return verdictFromMeError()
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

function base64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64Url(new Uint8Array(digest)) }
}

async function exchangeCode(code: string): Promise<{ token: string; refreshToken: string | null; accountToken: string | null } | null> {
  try {
    // localStorage, not sessionStorage: WKWebView clears sessionStorage on a
    // cross-origin navigation (127.0.0.1 -> auth.heightlab.cn and back), which
    // silently destroyed the PKCE verifier and made the callback flash back.
    const verifier = localStorage.getItem(PKCE_VERIFIER_KEY) ?? ''
    localStorage.removeItem(PKCE_VERIFIER_KEY)
    const res = await Promise.race([
      fetch(`${LOGTO_ENDPOINT}/oidc/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: LOGTO_APP_ID,
          redirect_uri: REDIRECT_URI,
          code,
          code_verifier: verifier,
        }).toString(),
      }),
      new Promise<Response>((_resolve, reject) => {
        // 换码请求挂起时不能让登录门永远停在 checking（卡粒子）：15s 后
        // 按失败处理并落到登录页，用户可重试。
        window.setTimeout(() => reject(new Error('exchange timeout')), 15_000)
      }),
    ])
    if (!res.ok) return null
    const data = await res.json()
    // HeightLab cloud APIs authenticate with the Logto ID token (JWT), the
    // same credential the legacy frontend used; access_token alone is
    // rejected with AUTH_TOKEN_INVALID.
    const token = typeof data.id_token === 'string'
      ? data.id_token
      : (typeof data.access_token === 'string' ? data.access_token : null)
    if (!token) return null
    return {
      token,
      refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
      // Logto Account API 需要 OP 签发的 opaque access token（不是 ID token）。
      accountToken: typeof data.access_token === 'string' ? data.access_token : null,
    }
  } catch {
    return null
  }
}

async function signInRedirect(mode: InteractionMode): Promise<void> {
  const { verifier, challenge } = await pkcePair()
  localStorage.setItem(PKCE_VERIFIER_KEY, verifier)
  const params = new URLSearchParams({
    client_id: LOGTO_APP_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    // offline_access：让 Logto 返回 refresh_token，宿主可在 access token
    // 过期前静默续期，避免会话中途所有工具调用 401。
    scope: 'openid profile email offline_access',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: Math.random().toString(36).slice(2),
    // Logto 支持 interaction_mode：注册直达注册页，登录直达登录页。
    interaction_mode: mode,
    /* 2026-11-03（0.5.3 批 3，B3 登出免密重登修复）：
     * prompt=login 强制 Logto 显示登录页，即使用户已有 SSO 会话。
     * 没有这个参数，登出后点击登录会复用旧 SSO 会话直接免密进入，
     * 用户无法切换账号（退出失去意义）。 */
    prompt: 'login',
  })
  const loginUrl = `${LOGTO_ENDPOINT}/oidc/auth?${params.toString()}`
  // 0.3.17 成熟逻辑：主窗口原地跳转（嵌入式登录，无弹窗）。WKWebView 在同一
  // 窗口内完成 Logto 交互并回到 /callback，SPA 回退保证回调页能换码登录。
  window.location.href = loginUrl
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
    /* O78：注册不再校验邀请码——服务端已恒放行，这里直接走注册跳转。
     * 保留宿主就绪等待（干净机器首次启动需完成初始化）。 */
    setBusy(true)
    setError(null)
    try {
      if (!(await waitForHostReady())) {
        setError('服务正在初始化，请稍候几秒后重试')
        return
      }
      await signInRedirect('signUp')
    } catch {
      setError('网络异常，请稍后重试')
    } finally {
      setBusy(false)
    }
  }


  const startLogin = async () => {
    setError(null)
    setBusy(true)
    try {
      await signInRedirect('signIn')
    } catch {
      setError('网络异常，请稍后重试')
    } finally {
      setBusy(false)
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
                try {
                  localStorage.removeItem(TOKEN_KEY)
                  localStorage.removeItem(REFRESH_TOKEN_KEY)
                  localStorage.removeItem(ACCOUNT_TOKEN_KEY)
                  localStorage.removeItem(PKCE_VERIFIER_KEY)
                } catch { /* ignore */ }
                setError(null)
                window.location.reload()
              }}
            >
              重置登录
            </button>
          </>
        )}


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
              setStoredToken(mockJwt)
              void (async () => {
                await pushTokenToHost(mockJwt)
                window.location.reload()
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
    const clearStoredCredentials = (): void => {
      try {
        localStorage.removeItem(TOKEN_KEY)
        localStorage.removeItem(ACCOUNT_TOKEN_KEY)
      } catch { /* ignore */ }
    }
    const stripCallbackUrl = (): void => {
      try {
        window.history.replaceState({}, '', window.location.pathname)
      } catch { /* ignore */ }
    }
    void (async () => {
      try {
        if (code) {
          console.log('[hl/auth] exchangeCode start')
          const auth = await exchangeCode(code)
          console.log('[hl/auth] exchangeCode result', formatLoginDiag(classifyLoginError({ stage: 'exchange', ok: auth !== null })))
          if (auth) {
            /* O626/O629：三态判定单一权威（verdictFromMe* 纯函数）——
             * 旧实现 `if (auth && await hostAcceptsToken(...))` 把三态字符串当布尔，
             * 'invalid'/'unreachable' 均为真 → 503 也走 signed-in（假登录）。 */
            const verdict = await hostAcceptsToken(auth.token)
            if (verdict === 'unreachable') {
              /* Logto 换码成功但宿主暂时连不上登录服务：保留刚拿到的凭据
               * （下次启动 / 点重试自动恢复），但绝不进 signed-in。 */
              setStoredToken(auth.token)
              if (auth.refreshToken) setStoredRefreshToken(auth.refreshToken)
              if (auth.accountToken) setStoredAccountToken(auth.accountToken)
              stripCallbackUrl()
              const outcome = outcomeForVerdict(verdict)
              finish(outcome.state, outcome.message)
              return
            }
            if (verdict === 'invalid') {
              clearStoredCredentials()
              stripCallbackUrl()
              const outcome = outcomeForVerdict(verdict)
              finish(outcome.state, outcome.message)
              return
            }
            /* verdict === 'ok'：仅凭据有效才继续推宿主。 */
            /* O78：注册后不再绑定邀请码（限制已取消）。 */
            setStoredToken(auth.token)
            if (auth.refreshToken) setStoredRefreshToken(auth.refreshToken)
            if (auth.accountToken) setStoredAccountToken(auth.accountToken)
            const pushed = await pushTokenToHost(auth.token, auth.refreshToken ?? undefined, auth.accountToken ?? undefined)
            /* O626/O629：/hl/auth 非 2xx 或 ok!==true = 宿主没建会话 → 不得 signed-in。 */
            if (!pushed.ok) {
              stripCallbackUrl()
              const outcome = outcomeForVerdict('ok', pushed)
              if (outcome.state === 'signed-out') clearStoredCredentials()
              finish(outcome.state, outcome.message)
              return
            }
            // HeightLab：首次登录（或登出后重登）宿主会按用户重启并重新导航。
            // 绝不能在旧文档上 finish(signed-in)：10s 空等后挂载真实 UI
            // 会撞上正在重启的 Host，例子页/工作区会永远停在 loading。
            if (pushed.restartExpected) {
              /* 2026-11-03 修复：restartExpected 时不能清除 watchdog——
               * 如果壳 watcher 没有导航（如开发版 HOME 不一致），前端会永远卡住。
               * 让 watchdog 继续运行，12s 后超时显示登录页，用户可重试。
               * 2026-11-03 深夜修正：restartExpected 时必须调用 finish('signed-in')——
               * 否则 AppRoot 永远停留在 checking 阶段（粒子页面）。
               * 壳导航会重启宿主并刷新页面，所以这里先进入主界面没关系。 */
              console.log('[hl/auth] restartExpected, finishing signed-in and waiting for shell navigation')
              stripCallbackUrl()
              finish('signed-in')
              return
            }
            // Strip the code from the URL.
            stripCallbackUrl()
            finish('signed-in')
            return
          }
          stripCallbackUrl()
        }
        const existing = storedToken()
        if (existing) {
          const verdict = await hostAcceptsToken(existing)
          if (verdict === 'ok') {
            const pushed = await pushTokenToHost(existing, storedRefreshToken() ?? undefined, storedAccountToken() ?? undefined)
            const outcome = outcomeForVerdict('ok', pushed)
            if (outcome.state === 'signed-in') {
              finish('signed-in')
              return
            }
            if (outcome.state === 'signed-out') clearStoredCredentials()
            /* push 失败（503/网络）：本地凭据仍在，留在登录页可重试（不清态）。 */
            finish(outcome.state, outcome.message)
            return
          }
          /* O111/O629：unreachable 不清凭据（登录页可重试）；invalid 清凭据重登。 */
          const outcome = outcomeForVerdict(verdict)
          if (outcome.state === 'signed-out') clearStoredCredentials()
          finish(outcome.state, outcome.message)
          return
        }
        stripCallbackUrl()
        finish('signed-out')
      } catch (error) {
        /* O629：未预期异常不因网络波动清掉既有本地凭据；剥离回调参数后落到登录页。 */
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
