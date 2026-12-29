/**
 * HeightLabMultiPublish —— 四平台一键发布（O176，1130 用户要求）
 *
 * ## 用户要的完整流程（原话）
 * 「1. 平台选择：用户可以勾选要发布的平台（目前我们一共支持 4 个），如果全部勾选，
 *   就挨个发布。2. 发布内容：发布时包含标题、话题和文案。3. 登录校验：如果在发布
 *   过程中账号登录过期，就需要弹窗让用户重新登录，然后再一个一个开始发布。
 *   发布完成之后，就可以直接在运营面板开始观测数据。」
 *
 * ## 为什么框架和平台实现要分开
 * 发布流程（勾选 → 串行 → 登录复查 → 记记录）是**平台无关**的；
 * 而每个平台的「上传控件 + 表单选择器」完全不同。所以：
 *   · 本组件 = 平台无关的**编排层**（4 选 N / 串行 / 断点续 / 留痕）
 *   · `hl_ops_publish`（Rust） = 逐平台的**执行层**（四个平台各有独立执行器；
 *     小红书/视频号的 DOM 交互**尚未真机验证** → 结果里 `liveTested:false`）
 * 未实现的平台会在执行层返回明确错误，编排层如实展示并继续下一个——
 * 绝不静默跳过（用户明确要求「失败显性上报，禁止静默跳过」）。
 *
 * ## 串行而非并发（用户明确要求「挨个发布」）
 * 并发上传 4 个平台 = 4 个窗口同时抢带宽 + 风控更容易命中；
 * 串行还能保证「第 2 个平台登录过期时，前 1 个的结果已经落库」。
 *
 * ## 登录过期怎么处理（不从头开始）
 * 每个平台发布前先探登录态；过期 → 弹窗引导扫码 → **只重试该平台**，
 * 已成功的不重发（避免重复作品）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

/** 与 HeightLabOpsPage 的 ProviderId 保持一致（那里是 type-only，这里需要值）。 */
export type PublishProviderId = 'douyin' | 'shipinhao' | 'xhs' | 'bilibili'

interface PublishProviderDef {
  id: PublishProviderId
  name: string
  loginUrl: string
  /** 执行层是否已实现（false 时 UI 会明确标注「即将支持」，避免用户以为能发）。 */
  implemented: boolean
}

/**
 * 四平台定义。`implemented` 必须与 Rust 侧 `hl_ops_publish` 的实际分支一致——
 * 加了平台实现才把这里改成 true，否则用户会以为能发但实际报错。
 */
/* ⭐⭐⭐O176（1202 真机实测发现）：**这张表曾经只放行抖音**。
 *
 * Rust 侧 `hl_ops_publish` 早已有四个独立执行器（Douyin / Bilibili / Xhs /
 * Shipinhao），但这里 xhs/shipinhao/bilibili 全是 `implemented: false` ——
 * 复选框 `disabled`，用户**根本点不到**。于是「四平台发布」实际只有 1/4 可用，
 * 而所有源码级门禁（查 Rust 分支、查章程、查契约）全绿。
 *
 * 这又是**反面清单 17「登记了但到不了」**：执行层写完 ≠ 用户能用到。
 * 判据必须从「源码里有」升级到「UI 可点」——已加 I10ex3 门禁：
 * 本表 implemented 必须与 Rust 的 provider 分支一一对应，缺一即 FAIL。
 *
 * ⚠️ 未真机实测的平台仍要靠结果文案如实提示（见 Rust 侧 liveTested:false），
 * **本表只表示「能点」，不表示「已验证」**——两者不能混为一谈。 */
export const PUBLISH_PROVIDERS: readonly PublishProviderDef[] = [
  { id: 'douyin', name: '抖音', loginUrl: 'https://creator.douyin.com/', implemented: true },
  { id: 'xhs', name: '小红书', loginUrl: 'https://creator.xiaohongshu.com/', implemented: true },
  { id: 'shipinhao', name: '视频号', loginUrl: 'https://channels.weixin.qq.com/', implemented: true },
  { id: 'bilibili', name: 'B站', loginUrl: 'https://member.bilibili.com/', implemented: true },
] as const

/** 单平台发布状态（串行编排的核心状态机）。 */
export type PublishState = 'idle' | 'checking' | 'need-login' | 'uploading' | 'done' | 'failed' | 'unsupported'

export interface PlatformPublishStatus {
  state: PublishState
  message?: string
}

/** cover 屏交接过来的载荷（见 ReplicationWizard 的 cover 屏）。 */
export interface PublishHandoff {
  deliverable?: string | null
  posterSets?: Array<{ title: string; cover: string; image?: string }>
  /** 1228 F1：封面屏单选带入的封面（缺省回退第 1 组，保持旧交接兼容）。 */
  selectedPoster?: { title: string; cover: string; image?: string } | null
  copyDraft?: string
  at?: number
}

const HANDOFF_KEY = 'hl-publish-handoff'

/** 读交接载荷（cover 屏写入；读过即清，避免下次误用旧数据）。 */
export function readPublishHandoff(): PublishHandoff | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY)
    if (raw === null) return null
    const parsed = JSON.parse(raw) as PublishHandoff
    return typeof parsed === 'object' && parsed !== null ? parsed : null
  } catch {
    return null
  }
}

export function clearPublishHandoff(): void {
  try { sessionStorage.removeItem(HANDOFF_KEY) } catch { /* 非致命 */ }
}

interface InvokeFn {
  (cmd: string, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown>
}

export interface MultiPublishProps {
  /** Tauri invoke（由宿主注入，避免本模块直接依赖 @tauri-apps/api）。 */
  invoke: InvokeFn
  /** 读视频文件为 base64（宿主已有 /hl/ops/read-video 通道）。 */
  readVideoBase64: (path: string) => Promise<{ ok: boolean; base64?: string; name?: string; error?: string }>
  /** 发布开始前可选的登录态探测（返回 true=已登录）。缺省视为已登录，交给执行层判断。 */
  probeLogin?: (provider: PublishProviderId) => Promise<boolean>
  /** 打开扫码窗。 */
  openLogin: (provider: PublishProviderId, url: string) => Promise<void>
  /** 每个平台发布成功后的回调（写 publish_record 供运营面板 T+N 观测）。 */
  onPublished?: (provider: PublishProviderId, info: { title: string; description: string; tags: string[] }) => void
  /** 关闭面板。 */
  onClose?: () => void
}

/** 把「文案草案 + 标题」拼成平台发布用的 description（话题单独传）。 */
function buildDescription(copyDraft: string, title: string): string {
  const lines = copyDraft.split('\n').map(l => l.trim()).filter(l => l !== '')
  /* 首句通常就是标题（我们的文案结构如此），去掉避免重复 */
  const body = lines.length > 0 && lines[0] === title ? lines.slice(1) : lines
  return body.join('\n')
}

/** 本地封面路径转同源 /hl/local-media 地址（带文件名后缀，保证图片类型识别正确）。 */
function coverImageUrl(p?: string): string | undefined {
  if (p === undefined || p === '') return undefined
  if (/^https?:\/\//i.test(p) || p.startsWith('/hl/')) return p
  const name = p.split('/').pop() || 'cover.jpg'
  return `/hl/local-media/${encodeURIComponent(name)}?path=${encodeURIComponent(p)}`
}

/** 读取所选封面图为 base64（走同源 /hl/local-media，失败返回空对象不阻断发布填表）。 */
async function readPosterBase64(p?: string): Promise<{ base64?: string; name?: string }> {
  try {
    const url = coverImageUrl(p)
    if (url === undefined) return {}
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000) })
    if (!r.ok) return {}
    const buf = new Uint8Array(await r.arrayBuffer())
    let bin = ''
    for (let i = 0; i < buf.length; i += 0x8000) {
      bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    }
    return { base64: btoa(bin), name: p?.split('/').pop() || 'cover.jpg' }
  } catch { return {} }
}

export function HeightLabMultiPublish(props: MultiPublishProps): ReactNode {
  const handoff = useMemo(() => readPublishHandoff(), [])
  const [selected, setSelected] = useState<Record<PublishProviderId, boolean>>(() => ({
    douyin: true, xhs: false, shipinhao: false, bilibili: false,
  }))
  /* 1228 F1：封面单选——优先取封面屏选中的 selectedPoster 所在下标，缺省第 0 组。 */
  const [posterIdx, setPosterIdx] = useState<number>(() => {
    const list = handoff?.posterSets ?? []
    const target = handoff?.selectedPoster
    if (target !== undefined && target !== null) {
      const idx = list.findIndex(p => (target.image !== undefined && p.image === target.image) || p.title === target.title)
      if (idx >= 0) return idx
    }
    return 0
  })
  const posters = handoff?.posterSets ?? []
  const activePoster = posters[posterIdx] ?? handoff?.selectedPoster ?? posters[0] ?? null
  /* 标题默认取当前选中封面的标题（用户可在下方改）。 */
  const [title, setTitle] = useState<string>(() => handoff?.selectedPoster?.title ?? handoff?.posterSets?.[0]?.title ?? '')
  const [extraTags, setExtraTags] = useState<string>('')
  const [status, setStatus] = useState<Partial<Record<PublishProviderId, PlatformPublishStatus>>>({})
  const [running, setRunning] = useState(false)
  const cancelledRef = useRef(false)

  useEffect(() => () => { cancelledRef.current = true }, [])

  const setOne = useCallback((id: PublishProviderId, s: PlatformPublishStatus): void => {
    setStatus(prev => ({ ...prev, [id]: s }))
  }, [])

  /** 发布单个平台。返回 true=成功。 */
  const publishOne = useCallback(async (def: PublishProviderDef): Promise<boolean> => {
    if (!def.implemented) {
      setOne(def.id, {
        state: 'unsupported',
        message: '该平台发布通道尚未实现（需逐平台实测表单选择器）。已跳过，未做任何操作。',
      })
      return false
    }
    const filePath = handoff?.deliverable ?? ''
    if (filePath === '') {
      setOne(def.id, { state: 'failed', message: '没有成片路径（请先在向导里生成成片）' })
      return false
    }
    if (title.trim() === '') {
      setOne(def.id, { state: 'failed', message: '标题为空（发布必须带标题）' })
      return false
    }

    /* ① 登录态探测（可失败：探测不到不算错，交给执行层） */
    if (props.probeLogin !== undefined) {
      setOne(def.id, { state: 'checking', message: '检查登录态…' })
      let loggedIn = true
      try {
        loggedIn = await props.probeLogin(def.id)
      } catch { loggedIn = true }
      if (!loggedIn) {
        setOne(def.id, { state: 'need-login', message: '登录已过期，请扫码后重试本平台（不会重发已成功的平台）' })
        return false
      }
    }

    /* ② 读文件 → 调执行层 */
    setOne(def.id, { state: 'uploading', message: '读取成片…' })
    let file: Awaited<ReturnType<MultiPublishProps['readVideoBase64']>>
    try {
      file = await props.readVideoBase64(filePath)
    } catch (err) {
      setOne(def.id, { state: 'failed', message: `读视频失败：${err instanceof Error ? err.message : String(err)}` })
      return false
    }
    if (!file.ok || file.base64 === undefined) {
      setOne(def.id, { state: 'failed', message: `读视频失败：${file.error ?? '未知'}` })
      return false
    }

    setOne(def.id, { state: 'uploading', message: `正在发布到${def.name}…（窗口会弹出，可在其中确认）` })
    const tags = [
      ...extraTags.split(/[,，\s]+/).map(t => t.trim()).filter(t => t !== ''),
    ]
    try {
      const coverPayload = def.id === 'douyin' ? await readPosterBase64(activePoster?.image) : {}
      const res = await props.invoke('hl_ops_publish', {
        provider: def.id,
        fileBase64: file.base64,
        fileName: file.name ?? 'video.mp4',
        title: title.trim(),
        description: buildDescription(handoff?.copyDraft ?? '', title.trim()),
        tags,
        /* 安全默认：只填表不提交（平台风控，不绕过）。用户可在窗口里手动点发布。 */
        submit: false,
        coverBase64: coverPayload.base64,
        coverFileName: coverPayload.name,
      }, 180_000) as { ok?: boolean; reason?: string; cover?: { ok?: boolean; skipped?: boolean } } | undefined

      if (res?.ok === true) {
        const cov = res.cover
        const msg = cov !== undefined && !cov.skipped
          ? (cov.ok === true ? '封面已设置 · 已填表完成，请在窗口里确认后点发布' : '已填表完成（封面自动设置未完成，请在窗口手动选封面后点发布）')
          : '已填表完成，请在窗口里确认后点发布'
        setOne(def.id, { state: 'done', message: msg })
        props.onPublished?.(def.id, {
          title: title.trim(),
          description: buildDescription(handoff?.copyDraft ?? '', title.trim()),
          tags,
        })
        return true
      }
      setOne(def.id, { state: 'failed', message: res?.reason ?? '执行层未返回 ok' })
      return false
    } catch (err) {
      setOne(def.id, { state: 'failed', message: err instanceof Error ? err.message : String(err) })
      return false
    }
  }, [handoff, title, extraTags, activePoster, props, setOne])

  /** 串行发布全部勾选的平台（用户明确要求「挨个发布」）。 */
  const start = useCallback(async (): Promise<void> => {
    if (running) return
    cancelledRef.current = false
    setRunning(true)
    setStatus({})
    try {
      for (const def of PUBLISH_PROVIDERS) {
        if (cancelledRef.current) break
        if (selected[def.id] !== true) continue
        /* 串行是刻意的：避免并发上传触发平台风控。 */
        await publishOne(def)
      }
    } finally {
      setRunning(false)
    }
  }, [running, selected, publishOne])

  /** 只重试某个平台（登录过期后的恢复路径，不重发已成功的）。 */
  const retryOne = useCallback((id: PublishProviderId): void => {
    const def = PUBLISH_PROVIDERS.find(d => d.id === id)
    if (def === undefined || running) return
    void (async () => {
      setRunning(true)
      try { await publishOne(def) } finally { setRunning(false) }
    })()
  }, [running, publishOne])

  const anySelected = PUBLISH_PROVIDERS.some(d => selected[d.id] === true)
  const doneCount = PUBLISH_PROVIDERS.filter(d => status[d.id]?.state === 'done').length

  const stateLabel: Record<PublishState, string> = {
    idle: '待发布',
    checking: '检查登录…',
    'need-login': '需要重新登录',
    uploading: '发布中…',
    done: '已填表（待你确认提交）',
    failed: '失败',
    unsupported: '暂不支持',
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 16 }}>
      <div>
        <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 4 }}>发布到平台</div>
        <div style={{ fontSize: 12, opacity: 0.6 }}>
          勾选要发布的平台，会**逐个**发布（串行，避免并发被风控）。每个平台都会弹出编辑窗口，
          填好表后由你在窗口里确认提交。
        </div>
      </div>

      {/* 成片与文案摘要 */}
      <div style={{ fontSize: 12, opacity: 0.7, lineHeight: 1.7, background: 'rgba(0,0,0,0.03)', padding: 10, borderRadius: 8 }}>
        <div>成片：{handoff?.deliverable ?? '（未取到，请在向导里生成成片后重来）'}</div>
        <div>封面：{(handoff?.posterSets ?? []).length} 组可选（当前已选第 {posterIdx + 1} 组）</div>
        <div>文案：{(handoff?.copyDraft ?? '').split('\n').filter(l => l.trim() !== '').length} 句</div>
      </div>

      {/* 1228 F1：发布页直接预览所选封面，点缩略图可换选并同步标题 */}
      {posters.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px', borderRadius: 'var(--dsw-radius-md, 8px)', background: 'var(--dsw-alias-fill-secondary, rgba(127,127,127,0.06))' }}>
          <div style={{ fontSize: 'var(--dsw-font-caption-font-size, 12px)', fontWeight: 600, color: 'var(--dsw-alias-text-primary, inherit)' }}>本次发布封面</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {activePoster !== null && coverImageUrl(activePoster.image) !== undefined ? (
              <img
                src={coverImageUrl(activePoster.image)}
                alt={activePoster.title}
                style={{ width: 58, height: 102, objectFit: 'cover', borderRadius: 'var(--dsw-radius-md, 8px)', flexShrink: 0, background: 'var(--dsw-alias-fill-secondary, rgba(127,127,127,0.12))' }}
              />
            ) : null}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 'var(--dsw-font-base-font-size, 13px)', fontWeight: 600, lineHeight: 1.5, color: 'var(--dsw-alias-text-primary, inherit)' }}>{activePoster?.title ?? ''}</div>
              <div style={{ fontSize: 'var(--dsw-font-caption-sm-font-size, 11px)', opacity: 0.6, marginTop: 4 }}>点下方小图可换封面，标题会跟着切到该组标题</div>
            </div>
          </div>
          {posters.length > 1 ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {posters.map((p, i) => {
                const src = coverImageUrl(p.image)
                const cur = i === posterIdx
                return (
                  <button
                    key={`${p.title}-${i}`}
                    type="button"
                    onClick={() => { setPosterIdx(i); setTitle(p.title) }}
                    aria-pressed={cur}
                    title={p.title}
                    style={{
                      appearance: 'none', border: 'none', padding: 3, margin: -3, borderRadius: 'var(--dsw-radius-md, 8px)', cursor: 'pointer',
                      background: cur ? 'var(--dsw-alias-button-primary-fill, rgba(17,17,17,0.9))' : 'rgba(127,127,127,0.1)',
                    }}
                  >
                    {src !== undefined
                      ? <img src={src} alt={p.title} style={{ width: 32, height: 56, objectFit: 'cover', borderRadius: 'var(--dsw-radius-sm, 6px)', display: 'block' }} />
                      : <span style={{ fontSize: 'var(--dsw-font-caption-sm-font-size, 11px)', color: 'var(--dsw-alias-label-primary-foreground, #fff)', padding: 6, display: 'inline-block' }}>{i + 1}</span>}
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 标题（可改） */}
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 500 }}>标题（必填）</span>
        <input
          value={title}
          onChange={e => setTitle(e.target.value)}
          placeholder="例：难怪朋友都想顺走这块抹布"
          style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.15)', fontSize: 13 }}
        />
      </label>

      {/* 额外话题 */}
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 500 }}>话题（逗号分隔，可留空）</span>
        <input
          value={extraTags}
          onChange={e => setExtraTags(e.target.value)}
          placeholder="例：厨房好物,清洁神器"
          style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.15)', fontSize: 13 }}
        />
      </label>

      {/* 平台勾选 + 逐平台状态 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {PUBLISH_PROVIDERS.map((def) => {
          const st = status[def.id]
          const isSel = selected[def.id] === true
          return (
            <div
              key={def.id}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
                borderRadius: 10, border: `1px solid ${isSel ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0.1)'}`,
                background: isSel ? 'rgba(0,0,0,0.03)' : 'transparent',
              }}
            >
              <input
                type="checkbox"
                checked={isSel}
                disabled={running || !def.implemented}
                onChange={e => setSelected(prev => ({ ...prev, [def.id]: e.target.checked }))}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500 }}>
                  {def.name}
                  {!def.implemented ? (
                    <span style={{ marginLeft: 6, fontSize: 11, opacity: 0.55 }}>（通道未实现·需逐平台实测）</span>
                  ) : null}
                </div>
                {st !== undefined ? (
                  <div style={{
                    fontSize: 11, marginTop: 2,
                    color: st.state === 'failed' || st.state === 'need-login' ? '#c0392b'
                      : st.state === 'done' ? '#1e8449'
                        : st.state === 'unsupported' ? '#b9770e'
                          : 'rgba(0,0,0,0.55)',
                  }}>
                    {stateLabel[st.state]}{st.message !== undefined ? ` · ${st.message}` : ''}
                  </div>
                ) : null}
              </div>
              {st?.state === 'need-login' ? (
                <button
                  type="button"
                  onClick={() => { void props.openLogin(def.id, def.loginUrl) }}
                  style={{ fontSize: 12, padding: '5px 10px', borderRadius: 7, border: '1px solid rgba(0,0,0,0.2)', background: '#fff', cursor: 'pointer' }}
                >
                  扫码登录
                </button>
              ) : null}
              {(st?.state === 'failed' || st?.state === 'need-login') && def.implemented ? (
                <button
                  type="button"
                  onClick={() => retryOne(def.id)}
                  disabled={running}
                  style={{ fontSize: 12, padding: '5px 10px', borderRadius: 7, border: '1px solid rgba(0,0,0,0.2)', background: '#fff', cursor: running ? 'not-allowed' : 'pointer' }}
                >
                  重试本平台
                </button>
              ) : null}
            </div>
          )
        })}
      </div>

      {/* 操作区 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
        <button
          type="button"
          onClick={() => { void start() }}
          disabled={running || !anySelected || title.trim() === ''}
          style={{
            padding: '9px 20px', borderRadius: 9, fontSize: 13, fontWeight: 500,
            background: running || !anySelected || title.trim() === '' ? 'rgba(0,0,0,0.12)' : '#1a1a1a',
            color: running || !anySelected || title.trim() === '' ? 'rgba(0,0,0,0.4)' : '#fff',
            border: 'none', cursor: running || !anySelected || title.trim() === '' ? 'not-allowed' : 'pointer',
          }}
        >
          {running ? '发布中…' : `开始发布（${PUBLISH_PROVIDERS.filter(d => selected[d.id] === true).length} 个平台）`}
        </button>
        {doneCount > 0 ? (
          <span style={{ fontSize: 12, color: '#1e8449' }}>{doneCount} 个平台已填表完成</span>
        ) : null}
        {props.onClose !== undefined ? (
          <button
            type="button"
            onClick={props.onClose}
            style={{ marginLeft: 'auto', fontSize: 12, padding: '7px 14px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.15)', background: 'transparent', cursor: 'pointer' }}
          >
            关闭
          </button>
        ) : null}
      </div>

      <div style={{ fontSize: 11, opacity: 0.5, lineHeight: 1.6 }}>
        说明：发布采用「只填表不自动提交」的安全默认，你需要在弹出的编辑窗口里确认后手动点发布。
        失败或登录过期的平台可以单独重试，已成功的平台不会被重发。
      </div>
    </div>
  )
}
