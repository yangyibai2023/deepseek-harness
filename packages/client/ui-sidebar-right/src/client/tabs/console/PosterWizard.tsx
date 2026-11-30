/**
 * PosterWizard —— 海报图片模板 Agent 的向导（O175az，1201）。
 *
 * ## 这是「模板 Agent」的第 2 个样本，也是**骨架复用的第一次实测**
 * 爆款复刻是第 1 个（2100 行）。本文件目标是证明：
 * 有了 `wizardKit` 之后，第 2 个模板只需业务配置，代码量能压到 1/7。
 *
 * ## 与复刻的差异（哪些是真不同）
 * | 环节 | 爆款复刻 | 海报 |
 * |---|---|---|
 * | 素材 | 上传/链接 → 拆解视频 | **只要产品图**（海报不需要原片） |
 * | 理解 | 逐镜语义 + 物理四项 | **提取产品物理规格**（复用 product_normalize 的视觉分析能力） |
 * | 方案 | 分镜/文案/声音 | **海报风格 + 尺寸 + 文案** |
 * | 产出 | 多段视频 → 拼成成片 | 单张或多张海报（image_generate） |
 * | 交付 | 结果页双播放器 | 结果页图片网格 + 下载 |
 *
 * ## 复用了什么（一行都不用重写）
 * - `<WizardShell>`：箭头 + 圆点条 + 教程卡槽
 * - `computeNavSeq`：访问流水 → 导航序列（去重/排序/过滤瞬时屏）
 * - `useWizardSnapshot`：按会话落盘（去抖 + 精确 session）
 * - `safeNote` / `userFacingFailureMessage`：失败文案脱敏（商业机密红线）
 * - CSS：`console.module.css` 的 `wiz*` 类名（圆点/胶囊/上传卡/结果网格）
 *
 * ## 可回滚
 * `AGENT_WIZARDS.poster` 未登记时不会渲染本组件；`agentId` 默认 `replication`，
 * 老会话与老入口行为**零变化**。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './console.module.css'
import {
  WizardShell, computeNavSeq, useWizardSnapshot,
  safeNote, userFacingFailureMessage,
} from './wizardKit.tsx'
import { uploadAsset, registerAsset } from './ConsoleBody.tsx'
import type { TemplateWizardProps } from './ReplicationWizard.tsx'

/* ════════ 一、业务配置（新模板只需改这一段 + 各屏 JSX）════════ */

/** 屏枚举。瞬时屏（generating）不参与导航。 */
type Screen = 'upload' | 'style' | 'copy' | 'size' | 'specs' | 'generating' | 'failed' | 'result'

/** 业务步序（权威）。不含瞬时屏与失败屏。 */
const ORDER: Screen[] = ['upload', 'style', 'copy', 'size', 'specs', 'result']

/** 屏中文名（圆点 tooltip）。 */
const LABELS: Partial<Record<Screen, string>> = {
  upload: '上传产品图',
  style: '海报风格',
  copy: '海报文案',
  size: '尺寸与数量',
  specs: '确认方案',
  result: '结果',
  failed: '生成失败',
}

/** 瞬时屏：不进入导航序列（它们是「引擎正在跑」的实时态，不是可停留位置）。 */
const TRANSIENT: Screen[] = ['generating']

/** 海报风格档位（成本/风格可预期，不给模型猜）。 */
const STYLES = [
  { id: 'sale', name: '促销大促', desc: '高饱和 + 大字价格，适合活动' },
  { id: 'brand', name: '品牌质感', desc: '低饱和 + 留白，适合调性传播' },
  { id: 'minimal', name: '极简', desc: '纯色底 + 产品居中，通用' },
  { id: 'festival', name: '节日主题', desc: '节庆元素 + 暖色，特定节点' },
] as const
type StyleId = (typeof STYLES)[number]['id']

/** 尺寸档位（覆盖主流投放位）。 */
const SIZES = [
  { id: '3:4', name: '3:4 竖版', desc: '朋友圈 / 小红书（推荐）' },
  { id: '9:16', name: '9:16 竖屏', desc: '抖音 / 视频号' },
  { id: '1:1', name: '1:1 方图', desc: '电商主图 / 通用' },
  { id: '16:9', name: '16:9 横版', desc: 'B站 / 官网 banner' },
] as const
type SizeId = (typeof SIZES)[number]['id']

/** 上传的图片（与复刻同构：name/size/path/localUrl）。 */
interface PickedFile {
  name: string
  size: number
  uploading?: boolean
  path?: string
  localUrl?: string
}

/** 快照版本（改结构时 +1，旧快照自动失效——比迁移安全）。 */
const SNAP_VERSION = 1

/** 快照结构（`useWizardSnapshot` 会原样落盘）。 */
interface PosterSnapshot {
  v: number
  screen: Screen
  productName: string
  productImgs: PickedFile[]
  style: StyleId
  headline: string
  subline: string
  size: SizeId
  count: number
  posterPaths: string[]
  failureNote: string
  /** 访问流水（导航序列由 computeNavSeq 从它推导）。 */
  visited: Screen[]
}

/* ════════ 二、组件 ════════ */

export function PosterWizard(props: TemplateWizardProps): ReactNode {
  /* todos 暂时未用（未来可做「引擎空闲」兜底按钮，与复刻同款）；
   * 保留参数是为了让所有模板向导的 props 契约一致。 */
  const { sessionId, onExit } = props

  /* ── 业务状态（全部要进快照）── */
  const [screen, setScreen] = useState<Screen>('upload')
  /* O175m 的血泪教训：**真实进度位置 ≠ 当前查看位置**。
   * `progressScreen` 只在「下一步」真前进时变；`screen` 可被回看改。
   * 当前 UI 不直接显示它（回看提示已按用户要求去掉），但保留语义——
   * 将来做「回看态视觉区分」或「从历史页继续」时需要它。 */
  const [progressScreen, setProgressScreen] = useState<Screen>('upload')
  const _isLookingBack = screen !== progressScreen  // no-unused：显式表示回看语义
  void _isLookingBack
  const [productName, setProductName] = useState('')
  const [productImgs, setProductImgs] = useState<PickedFile[]>([])
  const [style, setStyle] = useState<StyleId>('brand')
  const [headline, setHeadline] = useState('')
  const [subline, setSubline] = useState('')
  const [size, setSize] = useState<SizeId>('3:4')
  const [count, setCount] = useState(1)
  const [posterPaths, setPosterPaths] = useState<string[]>([])
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['upload'])
  const [hydrated, setHydrated] = useState(false)
  const [busy, setBusy] = useState(false)

  /* ── 导航：真前进 vs 回看 ── */
  const goNext = (s: Screen): void => {
    setScreen(s)
    setProgressScreen(s)
    setVisited(v => (v.includes(s) ? v : [...v, s]))
  }
  const goLook = (s: Screen): void => {
    setScreen(s)  // 只改查看位置，不动 progressScreen
  }

  const navSeq = computeNavSeq(visited, ORDER, TRANSIENT)
  const navIdx = navSeq.indexOf(screen)
  /* ⭐O175az（1201 实测）：`navSeq` 只含**已访问**的屏，所以刚进入时
   * 会显示「共 1 步」——用户会以为整个模板只有一步。
   * 修：**未走完全程时显示计划总步数**（ORDER.length），走完后才用真实步数
   * （因为有些屏在特定选择下不出现，比如复刻里的换人物/换场景）。
   * 与 ReplicationWizard 的 `beforeSelect ? 12 : order.length` 同一手法。 */
  const walkedAll = ORDER.every(s => visited.includes(s))
  const totalSteps = walkedAll ? navSeq.length : ORDER.length
  const stepLabel = navIdx >= 0
    ? `第 ${String(navIdx + 1)} 步 · 共 ${String(totalSteps)} 步`
    : ''

  /* ══ 快照恢复（与复刻同构：精确 session + 版本闸 + 失败语义分流）══ */
  const restoredRef = useRef(false)
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (sessionId === '') { setHydrated(true); return }
        const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as { draft?: Record<string, unknown> | null }
        const snap = ((j.draft ?? {}) as { hlPosterWizard?: PosterSnapshot }).hlPosterWizard
        if (!alive) return
        if (snap === undefined || snap.v !== SNAP_VERSION) { setHydrated(true); return }
        restoredRef.current = true
        if (typeof snap.productName === 'string') setProductName(snap.productName)
        if (Array.isArray(snap.productImgs)) {
          /* ⭐O175ah 的血泪教训：快照里存的 `localUrl` 是 **blob: URL**，
           * 只在创建它的页面会话内有效 → 重载后破图。必须丢弃、只用 path 重建。 */
          const rebuilt = snap.productImgs
            .filter((x): x is PickedFile => typeof x === 'object' && x !== null)
            .map((x) => {
              const stale = typeof x.localUrl === 'string' && x.localUrl.startsWith('blob:')
              const url = typeof x.localUrl === 'string' && x.localUrl !== '' && !stale
                ? x.localUrl
                : (typeof x.path === 'string' && x.path !== ''
                  ? `/hl/local-media?path=${encodeURIComponent(x.path)}`
                  : undefined)
              return {
                name: String(x.name ?? ''),
                size: typeof x.size === 'number' ? x.size : 0,
                uploading: false,
                ...(url !== undefined ? { localUrl: url } : {}),
                ...(typeof x.path === 'string' ? { path: x.path } : {}),
              }
            })
          setProductImgs(rebuilt)
        }
        if (snap.style !== undefined) setStyle(snap.style)
        if (typeof snap.headline === 'string') setHeadline(snap.headline)
        if (typeof snap.subline === 'string') setSubline(snap.subline)
        if (snap.size !== undefined) setSize(snap.size)
        if (typeof snap.count === 'number') setCount(snap.count)
        if (Array.isArray(snap.posterPaths)) setPosterPaths(snap.posterPaths)
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => ORDER.includes(s) || TRANSIENT.includes(s)))
        }
        /* 瞬时屏不恢复（引擎没在跑，进去只会看到冻结的进度）→ 退回上一个完成步骤。 */
        const restored = TRANSIENT.includes(snap.screen) ? (snap.visited?.at(-1) ?? 'upload') : snap.screen
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* 宿主未就绪/无快照 → 从第 1 步开始 */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId])

  /* ══ 快照落盘（骨架统一实现：去抖 800ms + 精确 session）══ */
  const snapshot: Record<string, unknown> = {
    hlPosterWizard: {
      v: SNAP_VERSION, screen, productName, productImgs, style, headline, subline,
      size, count, posterPaths, failureNote, visited,
    } satisfies PosterSnapshot,
  }
  useWizardSnapshot(sessionId, snapshot, hydrated)

  /* ══ 上传（与复刻同一条链路：uploadAsset → 拿到本机 path）══ */
  const pickImages = async (files: FileList): Promise<void> => {
    const list = Array.from(files).slice(0, 9 - productImgs.length)
    if (list.length === 0) return
    for (const file of list) {
      const placeholder: PickedFile = { name: file.name, size: file.size, uploading: true }
      setProductImgs(prev => [...prev, placeholder])
      try {
        /* uploadAsset(kind, file) → **直接返回本机 path**（不是对象）。
         * 文档见 ConsoleBody.tsx:96 —— 别按猜的签名写。 */
        const path = await uploadAsset('image', file)
        void registerAsset('图片', file.name, path)
        setProductImgs(prev => prev.map(p =>
          p === placeholder
            ? { name: file.name, size: file.size, uploading: false, path, localUrl: URL.createObjectURL(file) }
            : p,
        ))
      } catch {
        setProductImgs(prev => prev.filter(p => p !== placeholder))
      }
    }
  }

  /* ══ 派发：把任务交给左侧对话（隐藏注入通道，界面零提示词泄露）══ */
  const dispatchGenerate = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    goNext('generating')
    const styleName = STYLES.find(s => s.id === style)?.name ?? style
    const sizeName = SIZES.find(s => s.id === size)?.name ?? size
    const text = [
      '【模板创作任务】海报图片',
      '',
      `产品：${productName !== '' ? productName : '（未填名称，请从产品图识别）'}`,
      `参考图：${productImgs.map(p => p.path).filter(Boolean).join('、') || '（未上传）'}`,
      `风格：${styleName}`,
      `尺寸：${sizeName}`,
      `数量：${String(count)} 张`,
      headline !== '' ? `主标题：${headline}` : '',
      subline !== '' ? `副标题：${subline}` : '',
      '',
      '执行要求：',
      '1. 先用视觉理解提取产品物理外观（形状/颜色/材质/部件），忽略促销文字与背景；',
      '2. 按上面风格与尺寸生成海报，产品必须与参考图一致，不得编造外观；',
      '3. 海报上的文字只用我给的标题/副标题，不要自己加价格或促销语；',
      '4. 生成后用 workflow_stage 上报，deliverable 填成品路径。',
    ].filter(Boolean).join('\n')
    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '海报图片', prompt: text }),
      })
    } catch {
      setBusy(false)
      setFailureNote(userFacingFailureMessage('generate'))
      goNext('failed')
    }
  }

  /* ══ 界面 ══ */
  const shell = (children: ReactNode): ReactNode => (
    <WizardShell
      navSeq={navSeq}
      navIdx={navIdx}
      labels={LABELS}
      stepLabel={stepLabel}
      onLook={goLook}
      classNames={{
        shell: css.wizShell, top: css.wizTop, navGroup: css.wizNavGroup,
        navArrow: css.wizNavArrow, navArrowOff: css.wizNavArrowOff,
        stepLabel: css.wizStepLabel, stepDots: css.wizStepDots,
        stepDot: css.wizStepDot, stepDotDone: css.wizStepDotDone, stepDotOn: css.wizStepDotOn,
      }}
    >
      {children}
    </WizardShell>
  )

  /* ⚠️ 类名必须与 console.module.css 里的**真实定义**一致：
   * 按钮是 `wizBtn` + `wizBtnPrimary`/`wizBtnGhost` + `wizBtnDisabled` 三件套；
   * 分段控件是 `wizSeg` + `wizSegOn`。
   * （我第一版凭印象写了 wizPrimary/wizGhost/wizSegBtn —— 全部不存在，
   *   按钮会完全没样式。类型检查查不出 CSS 类名，只能靠 grep 核对。） */
  const primaryBtn = (label: string, disabled: boolean, onClick: () => void): ReactNode => (
    <button
      type="button"
      className={`${css.wizBtn} ${css.wizBtnPrimary} ${disabled ? css.wizBtnDisabled : ''}`}
      disabled={disabled}
      onClick={onClick}
    >{label}</button>
  )
  const ghostBtn = (label: string, onClick: () => void): ReactNode => (
    <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`} onClick={onClick}>{label}</button>
  )

  /* ── 第 1 步：上传产品图 ── */
  if (screen === 'upload') {
    return shell(<>
      <div className={css.wizTitle}>上传产品图</div>
      <div className={css.wizSub}>海报会严格按这张图的产品外观来画（白底图或实拍最好）。</div>
      <div
        className={css.wizDrop}
        style={productImgs.length > 0 ? { padding: 10 } : undefined}
      >
        {productImgs.length === 0 ? (
          <label style={{ display: 'block', cursor: 'pointer', textAlign: 'center', padding: '24px 0' }}>
            <input
              type="file" accept="image/*" multiple hidden
              onChange={e => { if (e.target.files !== null) void pickImages(e.target.files) }}
            />
            <div style={{ fontSize: 15, fontWeight: 600 }}>点击选择产品图</div>
            <div style={{ fontSize: 12, opacity: 0.55, marginTop: 6 }}>JPG / PNG，最多 9 张</div>
          </label>
        ) : (
          <div className={css.wizImgGrid} style={{ marginTop: 0 }}>
            {productImgs.map((f, i) => (
              <div key={`${f.name}-${String(i)}`} className={css.wizImgCell}>
                {f.localUrl !== undefined ? <img src={f.localUrl} alt={f.name} /> : null}
                {f.uploading === true
                  ? <span className={css.wizImgUploading}>上传中…</span>
                  : <span className={css.wizImgOk}>✓</span>}
                <button
                  type="button" className={css.wizImgRemove} title="移除"
                  onClick={() => setProductImgs(prev => prev.filter((_, idx) => idx !== i))}
                >×</button>
              </div>
            ))}
            {productImgs.length < 9 ? (
              <label className={css.wizImgCell} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'transparent', border: '1px dashed currentColor', opacity: 0.5 }}>
                <input
                  type="file" accept="image/*" multiple hidden
                  onChange={e => { if (e.target.files !== null) void pickImages(e.target.files) }}
                />
                +
              </label>
            ) : null}
          </div>
        )}
      </div>
      <div style={{ border: '1px dashed rgba(0,0,0,0.18)', borderRadius: 14, padding: '12px 14px' }}>
        <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>产品名称（选填）</div>
        <input
          value={productName}
          placeholder="填写产品名称；不填的话，我从产品图识别"
          onChange={e => setProductName(e.target.value)}
          style={{ width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 14 }}
        />
      </div>
      <div className={css.wizActions}>
        {primaryBtn('下一步', productImgs.length === 0, () => goNext('style'))}
      </div>
    </>)
  }

  /* ── 第 2 步：海报风格 ── */
  if (screen === 'style') {
    return shell(<>
      <div className={css.wizTitle}>选海报风格</div>
      <div className={css.wizSub}>决定整体调性；选好后仍可回上一步改。</div>
      <div className={css.wizChoices}>
        {STYLES.map(s => (
          <button
            key={s.id} type="button"
            className={`${css.wizChoice} ${style === s.id ? css.wizChoiceOn : ''}`}
            onClick={() => setStyle(s.id)}
          >
            <span className={css.wizChoiceTitle}>{s.name}</span>
            <span className={css.wizChoiceDesc}>{s.desc}</span>
          </button>
        ))}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('upload'))}
        {primaryBtn('下一步', false, () => goNext('copy'))}
      </div>
    </>)
  }

  /* ── 第 3 步：海报文案 ── */
  if (screen === 'copy') {
    return shell(<>
      <div className={css.wizTitle}>海报上的文字</div>
      <div className={css.wizSub}>只写你要放上去的标题和副标题；不填我就按产品卖点拟。</div>
      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>主标题</div>
        <input
          className={css.wizLinkInput}
          value={headline}
          placeholder="例：一瓶搞定全家清洁"
          onChange={e => setHeadline(e.target.value)}
        />
      </div>
      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>副标题（选填）</div>
        <input
          className={css.wizLinkInput}
          value={subline}
          placeholder="例：天然植萃 · 温和不伤手"
          onChange={e => setSubline(e.target.value)}
        />
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('style'))}
        {primaryBtn('下一步', false, () => goNext('size'))}
      </div>
    </>)
  }

  /* ── 第 4 步：尺寸与数量 ── */
  if (screen === 'size') {
    return shell(<>
      <div className={css.wizTitle}>尺寸与数量</div>
      <div className={css.wizSub}>按投放位置选；数量越多耗时越长。</div>
      <div className={css.wizChoices}>
        {SIZES.map(s => (
          <button
            key={s.id} type="button"
            className={`${css.wizChoice} ${size === s.id ? css.wizChoiceOn : ''}`}
            onClick={() => setSize(s.id)}
          >
            <span className={css.wizChoiceTitle}>{s.name}</span>
            <span className={css.wizChoiceDesc}>{s.desc}</span>
          </button>
        ))}
      </div>
      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>生成数量</div>
        <div className={css.wizSegCtrl}>
          {[1, 2, 3, 4].map(n => (
            <button
              key={n} type="button"
              className={`${css.wizSeg} ${count === n ? css.wizSegOn : ''}`}
              onClick={() => setCount(n)}
            >{n} 张</button>
          ))}
        </div>
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('copy'))}
        {primaryBtn('下一步', false, () => goNext('specs'))}
      </div>
    </>)
  }

  /* ── 第 5 步：确认方案 ── */
  if (screen === 'specs') {
    const styleName = STYLES.find(s => s.id === style)?.name ?? style
    const sizeName = SIZES.find(s => s.id === size)?.name ?? size
    return shell(<>
      <div className={css.wizTitle}>确认方案</div>
      <div className={css.wizSub}>核对一下，确认后开始生成。</div>
      <div className={css.wizSummary}>
        <div>产品：{productName !== '' ? productName : '（从产品图识别）'}</div>
        <div>参考图：{String(productImgs.length)} 张</div>
        <div>风格：{styleName}</div>
        <div>尺寸：{sizeName}</div>
        <div>数量：{String(count)} 张</div>
        {headline !== '' ? <div>主标题：{headline}</div> : null}
        {subline !== '' ? <div>副标题：{subline}</div> : null}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('回去改', () => goLook('upload'))}
        {primaryBtn(busy ? '提交中…' : '开始生成', busy, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 生成中 ── */
  if (screen === 'generating') {
    return shell(<>
      <div className={css.wizTitle}>正在生成海报</div>
      <div className={css.wizSub}>左侧对话可以看到执行进度；生成完成后会自动到这里。</div>
      <div className={css.wizLoadingBar}><span style={{ width: '60%' }} /></div>
      <div className={css.wizActions}>{ghostBtn('回到方案', () => goLook('specs'))}</div>
    </>)
  }

  /* ── 失败 ── */
  if (screen === 'failed') {
    /* ⚠️ 只读 `failureNote`（失败专用槽），不读正向内容槽——
     * 这是 O175aq 的教训：一个槽承载多语义会让正常屏显示失败文案。 */
    const note = safeNote(failureNote) !== '' ? safeNote(failureNote) : userFacingFailureMessage('generate')
    return shell(<>
      <div className={css.wizTitle}>生成没完成</div>
      <div className={css.wizSub}>{note}</div>
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('specs'))}
        {primaryBtn('重试', false, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 结果 ── */
  return shell(<>
    <div className={css.wizTitle}>海报已生成</div>
    <div className={css.wizSub}>
      {posterPaths.length > 0 ? `共 ${String(posterPaths.length)} 张，可保存到本地。` : '生成完成，成品在左侧对话里。'}
    </div>
    {posterPaths.length > 0 ? (
      <div className={css.wizImgGrid}>
        {posterPaths.map(p => (
          <div key={p} className={css.wizImgCell}>
            <img src={p.startsWith('http') ? p : `/hl/local-media?path=${encodeURIComponent(p)}`} alt="海报" />
          </div>
        ))}
      </div>
    ) : null}
    <div className={css.wizActions}>
      {ghostBtn('再做一张', () => goLook('style'))}
      {primaryBtn('完成', false, onExit)}
    </div>
  </>)
}
