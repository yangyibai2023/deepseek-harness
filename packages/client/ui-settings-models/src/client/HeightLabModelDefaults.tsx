/**
 * HeightLab 官方提供商的默认模型配置（2026-10-17，O551 重做）。
 *
 * 输入框只保留文本模型 + 推理等级；图片/视频模型改到这里集中配置，
 * 用户不必每次在输入框里选。读写复用宿主 `/hl/model-mapping`（与
 * ModelSelect 同一份真源，避免两套默认值打架）。
 *
 * ⭐O551（1219 用户反馈「模型选项不符合规范、太简单不好看；设置默认模型
 * 不生效」）：
 *   · 三个下拉全部换成设计系统 Menu（灰底圆角触发器 + 选中对勾 + portal 定位），
 *     不再用浏览器原生 <select>；
 *   · 选项来源改为 `/hl/model-ratios` 白名单（token 计费文本模型），与输入框
 *     模型选择器同源，不再维护一份会过期的硬编码清单；
 *   · 保存后派发 `hl:model-mapping-changed`，输入框选择器即时刷新默认模型。
 */
import { useCallback, useEffect, useMemo, useState, type JSX, type ReactNode } from 'react'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import pickerCss from './HeightLabModelDefaults.module.css'

interface Option { id: string; label: string }

/** 展示名优先用产品中文名，未知 id 回退自身。 */
const TEXT_LABEL: Readonly<Record<string, string>> = {
  'deepseek-flash': 'DeepSeek V4.1 Flash',
  'deepseek-v4-flash': 'DeepSeek V4 Flash（旧名）',
  'deepseek-v4-pro': 'DeepSeek V4 Pro',
  'claude-sonnet-4-6': 'Claude Sonnet 4.6',
  'claude-sonnet-5': 'Claude Sonnet 5',
  'claude-opus-4-6': 'Claude Opus 4.6',
  'claude-opus-4-7': 'Claude Opus 4.7',
  'claude-opus-4-8': 'Claude Opus 4.8',
  'claude-opus-5': 'Claude Opus 5',
  'gpt-5.6-sol': 'GPT-5.6 Sol',
  'gpt-5.6-terra': 'GPT-5.6 Terra',
  'gpt-6-luna': 'GPT-6 Luna',
  'gpt-6-sol': 'GPT-6 Sol',
  'gpt-6.1-sol': 'GPT-6.1 Sol',
  'gpt-6.1-terra': 'GPT-6.1 Terra',
  'glm-5.2': 'GLM-5.2',
  'glm-5.3': 'GLM-5.3',
  'kimi-k2.7': 'Kimi K2.7',
  'kimi-k3': 'Kimi K3',
  'qwen3.7-plus': 'Qwen 3.7 Plus',
  'qwen3.7-max': 'Qwen 3.7 Max',
  'grok-4.5': 'Grok 4.5',
  'grok-4.7': 'Grok 4.7',
  'MiniMax-M3': 'MiniMax M3',
  'MiniMax-M3.1': 'MiniMax M3.1',
  'mimo-v2.6-pro': 'MiMo V2.6 Pro',
  'LongCat-2.0': 'LongCat 2.0',
}

const IMAGE_LABEL: Readonly<Record<string, string>> = {
  'gpt-image-2.6-flare': 'image 2.6 Flare',
  'gpt-image-2.6-sunburst': 'image 2.6 Sunburst',
  'gpt-image-2.5-flare': 'image 2.5 Flare',
  'gpt-image-2.5-sunburst': 'image 2.5 Sunburst',
  'gpt-image-2': 'image 2 1080P',
  'gpt-image-2-4k': 'image 2 4K',
}

const VIDEO_LABEL: Readonly<Record<string, string>> = {
  'MiniMax-H3': 'MiniMax H3',
}

interface Mapping { text: string; image: string; video: string }

const FALLBACK: Mapping = {
  text: 'deepseek-flash',
  image: 'gpt-image-2.6-flare',
  video: 'MiniMax-H3',
}

/* 兜底清单：`/hl/model-ratios` 不可达时仍可用（与服务端白名单同步维护）。 */
const FALLBACK_OPTIONS: Record<keyof Mapping, Option[]> = {
  text: [
    { id: 'deepseek-flash', label: TEXT_LABEL['deepseek-flash'] ?? 'deepseek-flash' },
    { id: 'deepseek-v4-pro', label: TEXT_LABEL['deepseek-v4-pro'] ?? 'deepseek-v4-pro' },
  ],
  image: [
    { id: 'gpt-image-2.6-flare', label: IMAGE_LABEL['gpt-image-2.6-flare'] ?? 'gpt-image-2.6-flare' },
    { id: 'gpt-image-2.6-sunburst', label: IMAGE_LABEL['gpt-image-2.6-sunburst'] ?? 'gpt-image-2.6-sunburst' },
  ],
  video: [
    { id: 'MiniMax-H3', label: 'MiniMax H3' },
  ],
}

function labelFor(category: keyof Mapping, id: string): string {
  const table = category === 'text' ? TEXT_LABEL : category === 'image' ? IMAGE_LABEL : VIDEO_LABEL
  return table[id] ?? id
}

function SelectRow({ label, hint, value, options, disabled, onPick }: {
  label: string
  hint: string
  value: string
  options: readonly Option[]
  disabled: boolean
  onPick: (id: string) => void
}): ReactNode {
  const [open, setOpen] = useState(false)
  const current = options.find(o => o.id === value)
  const display = current?.label ?? labelFor('text', value)
  return (
    <div className={pickerCss.row}>
      <span className={pickerCss.label}>{label}</span>
      <Menu
        open={open}
        onClose={() => { setOpen(false) }}
        portal
        align="start"
        dense
        className={pickerCss.select}
        listClassName={pickerCss.menu}
        selectedId={value}
        items={options.map(o => ({ id: o.id, label: o.label }))}
        onSelect={(id) => { onPick(id); setOpen(false) }}
        anchor={(
          <button
            type="button"
            className={pickerCss.trigger}
            aria-haspopup="menu"
            aria-expanded={open}
            disabled={disabled}
            onClick={() => { setOpen(v => !v) }}
          >
            <span className={pickerCss.value}>{display}</span>
            <span className={pickerCss.chevron}><IconChevronDownOutlineRegular /></span>
          </button>
        )}
      />
      <span className={pickerCss.hint}>{hint}</span>
    </div>
  )
}

/**
 * 三行下拉，写入同一条 model-mapping 记录。
 * @returns the default-model editor rows.
 */
export function HeightLabModelDefaults(): JSX.Element {
  const [mapping, setMapping] = useState<Mapping>(FALLBACK)
  const [options, setOptions] = useState<Record<keyof Mapping, Option[]>>(FALLBACK_OPTIONS)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void fetch('/hl/model-mapping')
      .then(res => res.json() as Promise<{ ok?: boolean; mapping?: Partial<Mapping> }>)
      .then((data) => {
        if (data.ok === true && data.mapping !== undefined) {
          setMapping({
            text: data.mapping.text ?? FALLBACK.text,
            image: data.mapping.image ?? FALLBACK.image,
            video: data.mapping.video ?? FALLBACK.video,
          })
        }
      })
      .catch(() => { /* 未登录：展示默认值 */ })
    void fetch('/hl/model-ratios')
      .then(res => res.json() as Promise<{ ok?: boolean; models?: Array<{ id?: string; billing?: string }> }>)
      .then((data) => {
        if (data.ok !== true || !Array.isArray(data.models)) return
        const text: Option[] = []
        const image: Option[] = []
        const video: Option[] = []
        for (const m of data.models) {
          if (typeof m.id !== 'string' || m.id === '') continue
          if (m.billing === 'token') text.push({ id: m.id, label: labelFor('text', m.id) })
          else if (m.billing === 'per-image') image.push({ id: m.id, label: labelFor('image', m.id) })
          else if (m.billing === 'per-video') video.push({ id: m.id, label: labelFor('video', m.id) })
        }
        setOptions({
          text: text.length > 0 ? text : FALLBACK_OPTIONS.text,
          image: image.length > 0 ? image : FALLBACK_OPTIONS.image,
          video: video.length > 0 ? video : FALLBACK_OPTIONS.video,
        })
      })
      .catch(() => { /* 保留兜底清单 */ })
  }, [])

  const persist = useCallback((patch: Partial<Mapping>): void => {
    setMapping(prev => ({ ...prev, ...patch }))
    setSaving(true)
    setError(null)
    void fetch('/hl/model-mapping', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { message?: string }
          throw new Error(data.message ?? '保存失败，请稍后重试。')
        }
        setSaved(true)
        window.setTimeout(() => { setSaved(false) }, 1800)
        // 输入框模型选择器刷新默认模型（新会话立即跟随）。
        window.dispatchEvent(new CustomEvent('hl:model-mapping-changed', { detail: patch }))
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : '保存失败，请稍后重试。')
      })
      .finally(() => { setSaving(false) })
  }, [])

  const merged = useMemo<Record<keyof Mapping, Option[]>>(() => {
    const withCurrent = (category: keyof Mapping): Option[] => {
      const list = options[category]
      const current = mapping[category]
      if (list.some(o => o.id === current)) return list
      return [{ id: current, label: labelFor(category, current) }, ...list]
    }
    return { text: withCurrent('text'), image: withCurrent('image'), video: withCurrent('video') }
  }, [options, mapping])

  return (
    <div className={pickerCss.card}>
      <div className={pickerCss.head}>
        <span className={pickerCss.title}>默认模型</span>
        {saved && <span className={pickerCss.saved}>已保存</span>}
        {error !== null && <span className={pickerCss.error} role="alert">{error}</span>}
      </div>
      <SelectRow
        label="对话" hint="新会话默认使用" value={mapping.text}
        options={merged.text} disabled={saving}
        onPick={(id) => { persist({ text: id }) }}
      />
      <SelectRow
        label="图片" hint="图片生成使用" value={mapping.image}
        options={merged.image} disabled={saving}
        onPick={(id) => { persist({ image: id }) }}
      />
      <SelectRow
        label="视频" hint="视频生成使用" value={mapping.video}
        options={merged.video} disabled={saving}
        onPick={(id) => { persist({ video: id }) }}
      />
    </div>
  )
}
