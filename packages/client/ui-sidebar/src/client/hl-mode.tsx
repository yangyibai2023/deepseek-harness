/**
 * HeightLab 2026-08-29（企业版 M3）：左侧边栏「个人 | 团队」模式切换。
 *
 * 交互（用户 2026-08-29 拍板，2026-10-18 改版）：
 * - 所有登录用户可见切换项（云端组织能力降级时隐藏）。
 * - 已属于组织的用户点击「团队」直接进入企业模式。
 * - 不属于组织的用户点击「团队」弹出邀请码输入，加入成功后切企业模式；
 *   失败留在个人版，可随时切回。
 * - **2026-10-18 用户拍板**：本切换同时驱动 ds-bot 的 surface——「团队」= ds-bot
 *   模式，「个人」= 经典 Agent 模式（我们原本的页面）。两者绑成同一个入口，
 *   状态以 ds-bot 的实际 surface 为准（它自己的切换按钮改了也会同步回来）。
 *
 * 数据边界（2026-11-04 更新）：组织功能已整体取消——只有个人/团队两个模式，
 * 「OPC 团队」对所有账号无差别直进，不再查询组织归属。
 * 选择持久化 localStorage（hl.mode / hl.mode.orgId，orgId 恒为空串仅为兼容
 * 旧读取方）并广播 `hl:mode-changed`，品牌槽位插件与模板/专家数据层据此处理。
 */
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import css from './SidebarRoot.module.css'

export type HlMode = 'personal' | 'enterprise'

const LS_MODE = 'hl.mode'
const LS_ORG = 'hl.mode.orgId'

export function readHlMode(): { mode: HlMode; orgId: string } {
  try {
    const mode = window.localStorage.getItem(LS_MODE)
    const orgId = window.localStorage.getItem(LS_ORG) ?? ''
    return { mode: mode === 'enterprise' ? 'enterprise' : 'personal', orgId }
  } catch {
    return { mode: 'personal', orgId: '' }
  }
}

/* ── ds-bot surface 桥接（2026-10-18）───────────────────────────────────────
 * ds-bot 把「经典 Agent 模式 / 它的模式」存在 localStorage `ds-bot:surface`
 * （值 `agent` / `bot`），只在插件初始化时读一次；它没有对外暴露切换 API，
 * 但两种模式各有一个官方按钮：
 *   · 经典模式里：侧栏底部 `button.bt-return[aria-label="DS Bot"]` → 进它的模式
 *   · 它的模式里：账号按钮 `button.bt-account` → 菜单「切换经典 Agent 模式」
 * 因此优先点官方按钮（瞬时、无刷新）；找不到按钮（插件未装 / 文案变了）时
 * 回退到「写 storage + reload」——这条只依赖存储键，升级后依然成立。
 */
const DSBOT_SURFACE_KEY = 'ds-bot:surface'

export type DsBotSurface = 'agent' | 'bot'

/* ⭐⭐⭐O313（2026-12-07 用户拍板）——**团队模式整体下架**，代码全保留，随时回滚。
 *
 * ## 为什么下架（一句话）
 * 团队模式的壳（联系人 / 团队设置 / 协作 / Bot 列表）是好的，但它的**输入框残缺**：
 * 我们 V6 补丁把 ds-bot 原生的团队 composer 换成了个人模式那套（见
 * `patch-ds-bot.mjs` 补丁 2「团队侧栏复用我们的侧栏品牌行与输入框」），
 * 而我们的 composer 需要「HeightLab 项目(workspace)」，团队模式里没有这个概念
 * ——ds-bot 原生用的是自己的 `config.workspace`（团队工作目录，README 第 199 行），
 * 两套 workspace 语义从未建立映射。结果：团队模式 composer 显示成
 * 「选择项目」虚线空框、底部 chip 全消失、发送禁用（2026-12-07 用户实测截图）。
 *
 * 叠加两个存量缺陷（台账 O112）：
 * ① `heightlab-enterprise/client.js:151` 判 `ds-bot:surface === 'team'`，
 *    但**全仓没有任何写者产生 'team'**（只写 'agent'/'bot'）→ 企业管理入口从未注册；
 * ② `hl.mode` 与 `ds-bot:surface` 单向同步 → 两套判定会分叉（`/hl/app-state`
 *    报 `mode=team` 而 `surface=None`）。
 *
 * ## 用户裁决（2026-12-07）
 * > 「那还是先把团队模式下架吧，就不要搞那么复杂了，我们还是极致纯粹一点。
 * >  不过有一个问题，代码什么的不要删除，这样就可以随时回滚。」
 *
 * ## 回滚方式（一行）
 * 把下面 `TEAM_MODE_ENABLED` 改成 `true`，重建 client lib 即可完整恢复：
 * 按钮、choose、事件监听、enter 分支全部原样保留在下方（只是不再被触达）。
 * ⛔ 不要删除任何团队模式代码——用户明确要求保留以便随时回滚。
 * ⛔ 不要顺手「清理」没用到的变量/函数（tsc 的 noUnusedLocals 会报红；
 *    本文件的用法是让它们继续被引用，见下方 `void` 兜底）。
 *
 * ## 下架后的行为
 * · 模式切换行（个人 / OPC 团队）不渲染 → 用户看不到入口
 * · `ensureHomedToPersonal()` 仍然模块级执行 → **存量团队态自动归回个人**
 *   （这解决「老用户升级后卡在残缺团队页」的问题，无需手动清 storage）
 * · `hl:mode-change-request` / `hl:request-team-surface` 监听保留但内部提前返回
 *   （Agent 工具调 `heightlab_set_app_mode` 时不会再把人送进团队页） */
/* ⛔⛔ 开关必须是**运行时**读取，不能用 `const X: boolean = false` 编译期常量。
 *
 * 2026-12-07 实踩：写成编译期常量后，rolldown/tsdown 把 `if (!TEAM_MODE_ENABLED)`
 * 判为恒真，于是**团队模式的按钮 JSX、choose 里的 waitPlugin 轮询、
 * userTouchedRef 守卫全部被 tree-shake 删除**——产物里一个字节都不剩。
 * 结果：`verify-history-fixes` 里两条历史断言（0.5.6 抢切换 waitPlugin /
 * 归位 userTouchedRef）当场报「特征串均未命中」，推送门禁拦下。
 *
 * 更严重的是：用户明确要求「代码不要删除，随时回滚」，而 tree-shake 把代码
 * 从**产物**里删了 —— 回滚就必须连源码一起改回来，等于回滚路径失效。
 *
 * ⇒ 现在改成**运行时读 window 上的开关**（默认 false = 下架）。压缩器无法把它
 * 折叠成常量，所有团队代码原样保留在产物里；回滚只需在浏览器控制台执行
 * `window.__HL_TEAM_MODE__ = true` 并刷新（或把默认值改 true 后重建）。 */
function teamModeEnabled(): boolean {
  if (typeof window === 'undefined') return false
  const v = (window as unknown as { __HL_TEAM_MODE__?: unknown }).__HL_TEAM_MODE__
  return v === true
}
/** 保留旧名字以便阅读；实际取值走运行时函数（防 tree-shake 折叠）。 */
const TEAM_MODE_ENABLED_RAW = false
void TEAM_MODE_ENABLED_RAW

/** ds-bot 是否在场（它的 hub 在两种模式下都注册，可作为插件已加载的信号）。 */
function dsBotPresent(): boolean {
  if (typeof window === 'undefined') return false
  return (window as unknown as { dshBot?: unknown }).dshBot !== undefined
}

/** 读 ds-bot 当前 surface；插件不在场返回 undefined。 */
export function readDsBotSurface(): DsBotSurface | undefined {
  if (!dsBotPresent()) return undefined
  try {
    const raw = window.localStorage.getItem(DSBOT_SURFACE_KEY)
    /* 2026-11-03（0.5.4 FIX-18，用户要求「新用户默认进个人模式」）：
     *
     * 原来未写过时返回 'bot'（团队模式），理由是「ds-bot 自己的 readMode()
     * 默认 'bot'」。但这与 `hl.mode` 的默认值（'personal'）**不一致**，
     * 后果：全新用户首次启动时顶部「OPC 团队」高亮，直接落进团队模式，
     * 而产品预期是**个人模式首页**（文案/图片/视频创作台）。
     *
     * 现在两边对齐：未写过 → 'agent'（个人）。
     * ds-bot 自己的 readMode() 若默认 'bot'，会在它初始化时读同一 key；
     * 若首次启动读到的仍是空，DSH 侧的 surface 由我们的 switchDsBotSurface
     * 主动切到 agent（见 HlModeSwitcher 的挂载逻辑）。
     *
     * 已写过值的用户不受影响（尊重用户选择）。 */
    return raw === 'agent' ? 'agent' : raw === 'bot' ? 'bot' : 'agent'
  } catch {
    return 'agent'
  }
}

const nextFrame = (): Promise<void> => new Promise((resolve) => {
  window.requestAnimationFrame(() => { resolve() })
})

/* 启动归位（落个人页）在本页面生命周期内只允许发生一次。折叠侧栏会卸载
 * HlModeSwitcher、展开会重挂——重挂不是启动（2026-11-09 用户实测翻模式
 * 事故），模块级标记让重挂直接跳过归位；整页刷新后本模块重新求值，标记
 * 自然复位，启动归位语义不变。
 * 2026-11-27（O97）：标记移到模块级归位函数里（见文件底部 ensureHomedToPersonal）。 */

/** 等一小段时间（菜单展开有过渡动画，单帧不够）。 */
const wait = (ms: number): Promise<void> => new Promise((resolve) => {
  window.setTimeout(resolve, ms)
})

/**
 * 切换 ds-bot surface。
 * @param target - `bot` 进它的模式，`agent` 回经典 Agent 模式。
 * @returns 是否发起了一次切换（插件不在场时为 false）。
 */
export async function switchDsBotSurface(target: DsBotSurface): Promise<boolean> {
  if (!dsBotPresent()) return false
  if (readDsBotSurface() === target) return false
  // 2026-11-03（0.5.3）：优先走 hub.setSurface API——个人模式下 bt-return
  // 按钮根本不在 DOM（只在 bot surface 渲染），纯 DOM 点击会落空
  // （用户实测点 OPC 无反应）。hub 缺 API 时退回 DOM 点击后备。
  try {
    const hub = (window as unknown as { dshBot?: { setSurface?: (mode: DsBotSurface) => void } }).dshBot
    if (hub?.setSurface !== undefined) {
      hub.setSurface(target)
      return true
    }
  } catch { /* 后备 DOM 路径 */ }

  if (target === 'bot') {
    const button = document.querySelector<HTMLButtonElement>('button.bt-return')
    if (button !== null) {
      button.click()
      return true
    }
  } else {
    const account = document.querySelector<HTMLButtonElement>('button.bt-account')
    if (account !== null) {
      account.click()
      // 菜单在同一次点击后同步渲染；下一帧再找不到说明结构变了。
      await nextFrame()
      const item = [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')]
        .find(el => /切换经典|Switch to classic/i.test(el.textContent))
      if (item !== undefined) {
        item.click()
        return true
      }
      account.click() // 关掉没点中的菜单，保持界面干净
    }
  }

  // 回退：写存储后重载，ds-bot 初始化时会读到新值。
  try {
    window.localStorage.setItem(DSBOT_SURFACE_KEY, target)
  } catch { /* 隐私模式等：只能依赖上面的按钮路径 */ }
  window.location.reload()
  return true
}

/**
 * 打开 DS Bot 设置（用户 2026-10-18：「在我们原来的用户名上方，加一个单独的
 * DSH BOT 设置」）。它没有对外暴露 openSettings，但鲸鱼账号按钮
 * （`button.bt-account`）会弹菜单，「Bot 设置」直达设置页——那里已经包含
 * 外观/主题/强调色/头像动效、Bots、群聊、Connectors、能力、定时任务、用量、
 * Secrets、反馈、关于等全部个性化项。我们只借用同一个入口，保证行为与它原生
 * 一致，且它以后新增设置分区也自动可见。
 * @returns 是否成功打开设置面板。
 */
export async function openDsBotSettings(): Promise<boolean> {
  if (!dsBotPresent()) return false
  // 经典模式下先切到它的模式——设置面板只存在于那个 surface。
  if (readDsBotSurface() !== 'bot') {
    const switched = await switchDsBotSurface('bot')
    if (!switched) return false
    // surface 切换后菜单按钮要等一帧才挂上。
    for (let i = 0; i < 40; i += 1) {
      await nextFrame()
      if (document.querySelector('button.bt-account') !== null) break
    }
  }
  const account = document.querySelector<HTMLButtonElement>('button.bt-account')
  if (account === null) return false
  account.click()
  // 菜单是 `button.bt-account` 后插入的 `.bt-account-menu`，里面是普通 button。
  // 文案随语言变化（英文 "Bot settings" / 中文「Bot 设置」），两种都收。
  for (let i = 0; i < 20; i += 1) {
    await wait(80)
    const menu = document.querySelector('.bt-account-menu')
    const scope = menu ?? document
    const item = [...scope.querySelectorAll<HTMLElement>('button, [role="menuitem"]')]
      .find(el => /bot\s*(设置|settings)/i.test(el.textContent))
    if (item !== undefined) {
      item.click()
      return true
    }
  }
  account.click() // 没找到就收起菜单，不留浮层
  return false
}

/* 2026-11-27（O97 根因修复）：启动归位个人模式——**模块级执行，不依赖组件挂载**。
 * 原实现在 HlModeSwitcher 的 useEffect 里，而组件只在侧栏宽（≥1024px）时挂载
 * （SidebarRoot.tsx:327），小窗口用户组件不挂载 → 归位不执行 → 落团队页。
 * 现在模块加载即执行（页面生命周期内只一次），组件内只保留状态同步。 */
let homedThisLoad = false
function ensureHomedToPersonal(): void {
  if (homedThisLoad) return
  homedThisLoad = true
  try {
    window.localStorage.setItem(LS_MODE, 'personal')
    window.localStorage.setItem(LS_ORG, '')
    /* ⭐O313（2026-12-07）：团队模式下架 → **直接落 storage** 把 surface 归到
     * agent，不等插件 register。这一步解决两个真实问题：
     * ① 存量团队态（用户上次停在团队页，storage 里 surface='bot'）→ 升级后
     *    首帧就按个人模式渲染，不会闪一下残缺团队页；
     * ② 下面的 settle() 依赖 `switchDsBotSurface()`，而它开头 `if (!dsBotPresent())
     *    return false` —— 登录后页面刚重载时插件往往没 register，这一枪必落空
     *    （0.5.5 用户实测「重新登录后默认跳 OPC 团队页」就是这个原因）。
     * 现在先写 storage（存储键才是 ds-bot readMode() 的真源），settle 只做兜底。 */
    if (!teamModeEnabled()) window.localStorage.setItem(DSBOT_SURFACE_KEY, 'agent')
  } catch { /* 隐私模式等：仅内存态 */ }
  window.dispatchEvent(new CustomEvent('hl:mode-changed', { detail: { mode: 'personal', orgId: '' } }))
  let tries = 0
  const settle = (): void => {
    tries += 1
    if (readDsBotSurface() === 'agent') return
    void switchDsBotSurface('agent').then((switched) => {
      if (switched) return
      if (tries >= 60) {
        try {
          void fetch('/hl/boot-marker', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ hlSettle: true, stage: 'settle-exhausted', tries, surface: readDsBotSurface() }),
          }).catch(() => { /* 非致命 */ })
        } catch { /* 非致命 */ }
        return
      }
      window.setTimeout(settle, 500)
    })
  }
  settle()
}
// 模块加载即归位（不依赖组件挂载）
if (typeof window !== 'undefined') {
  ensureHomedToPersonal()
}

export function HlModeSwitcher() {
  const [sel, setSel] = useState(readHlMode)
  /* 2026-11-05（0.5.6）：用户显式切换标志——归位循环看到它立即让位（见下）。 */
  const userTouchedRef = useRef(false)
  // ds-bot 在场时以它的实际 surface 为准：它自己的切换按钮改了也要同步回来，
  // 否则两个入口会各说各话（轮询成本只是一次 localStorage 读）。
  const [surface, setSurface] = useState<DsBotSurface | undefined>(readDsBotSurface)
  /* 2026-11-04（用户澄清，覆盖昨晚 Bug B 的错误修法）：**组织功能已整体取消**。
   * 全世界只有两个模式：个人 / 团队（OPC）。任何账号点「OPC 团队」都直接切换，
   * 没有组织归属检查、没有邀请码、没有「联系管理员」提示——这些概念全部不存在。
   * 昨晚把邀请码面板改成「尚未加入企业团队，请联系管理员」提示仍是组织框架内
   * 的错误修法，本次连同 noOrgNotice/degraded/refreshOrgs 一起移除。 */

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = readDsBotSurface()
      setSurface(current => current === next ? current : next)
    }, 600)
    // 用户在侧栏点了团队工作区里的会话 → 自动切到团队页（保留团队工作区可见，
    // 让用户能手动回看团队对话；个人页的默认工作目录仍由隔离 effect 守住）。
    // ⭐O313（2026-12-07）：团队模式下架 → 该联动停用（否则点到团队会话会把人
    // 送进残缺的团队页）。原逻辑保留在下方，回滚改 TEAM_MODE_ENABLED 即恢复。
    const onRequestTeam = (): void => {
      if (!teamModeEnabled()) return
      void switchDsBotSurface('bot')
    }
    window.addEventListener('hl:request-team-surface', onRequestTeam)
    // C 组应用工具层（2026-10-30）：Agent 工具 heightlab_set_app_mode 的执行
    // 通道——走与用户点击完全相同的 enter() 路径（含 ds-bot surface 联动）。
    // 本 effect 依赖为空：enter 引用的是组件作用域函数（闭包稳定，不读会变的
    // state）。2026-11-04：移除 orgId 门槛——组织功能已取消，team 直进。
    // ⭐O313（2026-12-07）：团队模式下架 → Agent 工具只允许切「个人」，
    // 请求 team 时静默忽略（避免把人送进残缺团队页）。
    const onModeRequest = (event: Event): void => {
      const mode = (event as CustomEvent<{ mode?: unknown }>).detail.mode
      if (mode !== 'personal' && mode !== 'team') return
      if (mode === 'personal') {
        enter('personal', '')
        return
      }
      if (!teamModeEnabled()) return
      enter('enterprise', '')
    }
    window.addEventListener('hl:mode-change-request', onModeRequest)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('hl:request-team-surface', onRequestTeam)
      window.removeEventListener('hl:mode-change-request', onModeRequest)
    }
  }, [])

  const enter = (nextMode: HlMode, orgId: string) => {
    setSel({ mode: nextMode, orgId })
    try {
      window.localStorage.setItem(LS_MODE, nextMode)
      window.localStorage.setItem(LS_ORG, orgId)
    } catch { /* 隐私模式等：仅内存态 */ }
    window.dispatchEvent(new CustomEvent('hl:mode-changed', { detail: { mode: nextMode, orgId } }))
  }

  const choose = (mode: HlMode) => {
    /* ⭐O313（2026-12-07）：团队模式下架——禁掉「进团队」这条路径。
     * 仍允许 choose('personal')（它只把状态归到个人，是无害且需要的）。
     * ⛔ 保留下面全部原逻辑——回滚只需 TEAM_MODE_ENABLED=true。 */
    if (!teamModeEnabled() && mode !== 'personal') return
    // 用户显式切换：立即叫停启动归位循环（0.5.6 抢切换修复）。
    userTouchedRef.current = true
    // L1-B4（0.5.7 核查收窄）：插件未加载的启动窗口内点击 = switchDsBotSurface
    // 直接 false（hub/DOM/reload 三重兜底都够不着），用户看到「点了没反应」。
    // 审计评 P1 偏高（窗口只有几秒且再点一次自愈），修法从简：插件不在场时
    // 轮询等它加载（最多 5s）再切，不引入 reload 之类的重手法。
    const target = mode === 'enterprise' ? 'bot' : 'agent'
    if (!dsBotPresent()) {
      let waited = 0
      const waitPlugin = (): void => {
        if (dsBotPresent()) { void switchDsBotSurface(target); return }
        if (waited >= 5000) return
        waited += 250
        window.setTimeout(waitPlugin, 250)
      }
      waitPlugin()
    } else {
      void switchDsBotSurface(target)
    }
    if (mode === 'personal') {
      enter('personal', '')
      return
    }
    /* 2026-11-04（用户澄清）：组织功能已整体取消——所有账号点「OPC 团队」
     * 无差别直进团队模式。原来这里先查 /hl/org-context，空列表就弹邀请码
     * （0.5.4 前化石 UI）/提示联系管理员（0.5.4 首版错误修法）；我们自己的
     * 账号有组织数据所以从不触发，任何外部用户一撞就现形。 */
    enter('enterprise', '')
  }


  /* 2026-11-04（用户实测：重启后落在了团队页）：**启动归位个人模式**。
   * FIX-18 只解决了「新用户默认值」，但 surface/hl.mode 是持久化的——上次
   * 会话停在团队模式的话，重启仍落团队页。产品语义：个人模式是主页，
   * 团队是显式切换的工作场景，不跨会话保留（与既有铁律「启动必落新会话页」
   * 同一逻辑）。挂载时无条件归位：hl.mode=personal + surface=agent。
   *
   * 2026-11-05（0.5.5 用户实测「退出后重新登录，登录上之后默认跳到 OPC 团队页」）：
   * 原实现只在挂载时**试一次** `switchDsBotSurface('agent')`，而该函数开头是
   * `if (!dsBotPresent()) return false` —— 登录后页面刚重载，ds-bot 插件往往
   * 还没 register，于是这一枪必然落空，且**没有任何重试**。
   * 结果：`ds-bot:surface` 里持久化的 'bot'（用户上次停在团队页）一直生效，
   * 宿主日志实锤 `{"hlSync":true,"stage":"poll-publish-only","surface":"bot"}`
   * 连续多轮 —— 用户就被送进 OPC 团队页。
   *
   * 现在改成**轮询直到成功**：每 500ms 试一次，最多 60 次（30s），
   * 一旦 ds-bot 就绪且 surface 归位到 agent 就停。
   *
   * 2026-11-05（0.5.6，用户+本机 Playwright 实测抢切换）：上面「循环同时校验
   * 当前 surface」的让位设计**只对 agent 成立**——用户在窗口期点「OPC 团队」
   * 后 surface=bot，settle 的判据 `readDsBotSurface() === 'agent'` 不满足，
   * 下一次 500ms 重试会 `switchDsBotSurface('agent')` **把用户抢回个人模式**。
   * 修法：用户任何显式模式切换（choose）置 userTouchedRef，settle 每次迭代
   * 先检查——显式操作永远赢过启动归位。
   *
   * 2026-11-09（用户实测「团队模式折叠侧栏→展开，自动切回个人模式」）：
   * 归位的触发时机是**组件挂载**，而折叠会卸载本组件、展开会重挂——重挂
   * 被当成了「启动」，把用户正在使用的团队模式无条件抢回个人（hl.mode 与
   * ds-bot:surface 双存储被翻转）。归位的真实语义是「页面加载落个人页」，
   * 与组件挂载解耦：模块级标记保证本页面生命周期内只归位一次；整页刷新
   * （登录/重启）标记复位，启动归位语义不变。
   *
   * 2026-11-27（O97 根因修复）：归位逻辑**从组件 effect 移到模块级**——
   * 原实现依赖 HlModeSwitcher 挂载，而组件只在侧栏宽（≥1024px）时挂载
   * （SidebarRoot.tsx:327 `{wide && <HlModeSwitcher />}`）。小窗口用户组件
   * 不挂载 → 归位不执行 → 上次 surface='bot' 存活 → 落团队页。
   * 现在归位在模块加载时执行（不依赖任何组件），组件内只保留状态同步。 */
  useEffect(() => {
    // 归位已移到模块级（见文件底部 ensureHomedToPersonal），这里只同步状态
    const sync = (): void => {
      const next = readDsBotSurface()
      setSurface(current => current === next ? current : next)
    }
    const id = window.setInterval(sync, 600)
    return () => window.clearInterval(id)
  }, [])

  const personalActive = surface === undefined ? sel.mode === 'personal' : surface === 'agent'
  const teamActive = surface === undefined ? sel.mode === 'enterprise' : surface === 'bot'

  /* ⭐O313（2026-12-07）：团队模式下架 → 整个模式切换行不渲染。
   * 挂载点 SidebarRoot.tsx:415 是条件渲染（`{wide && <HlModeSwitcher />}`），
   * 返回 null 不会留下空壳/空高。
   * ⛔ 不要删下面的按钮 JSX——回滚只需把 TEAM_MODE_ENABLED 改回 true。 */
  if (!teamModeEnabled()) {
    // 让 personalActive/teamActive 保持被引用（noUnusedLocals 兜底），
    // 同时把「当前模式」留给调试用（不影响渲染）。
    void personalActive; void teamActive
    return null
  }

  return (
    <div>
      <div className={css.hlModeRow} role="group" aria-label="模式切换">
        <button
          type="button"
          className={clsx(css.hlModeSeg, personalActive && css.hlModeSegActive)}
          aria-pressed={personalActive}
          title="个人模式"
          onClick={() => { choose('personal') }}
        >
          个人
        </button>
        {/* 2026-10-27（1024-A6，用户拍板）：悬浮不再显示组织名（曾显示
            「极光物语」，暴露内部组织信息且无必要）。固定为「OPC 团队模式」。 */}
        <button
          type="button"
          className={clsx(css.hlModeSeg, teamActive && css.hlModeSegActive)}
          aria-pressed={teamActive}
          title="OPC 团队模式"
          onClick={() => { choose('enterprise') }}
        >
          OPC 团队
        </button>
      </div>
    </div>
  )
}
