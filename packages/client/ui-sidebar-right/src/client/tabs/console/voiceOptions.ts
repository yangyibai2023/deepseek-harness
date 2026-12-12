/**
 * ⭐O402（2026-12-13）：合并「独立克隆音色（/hl/voices）+ 人物资产原声（/hl/characters）」。
 *
 * 事故：复刻/口播音色下拉框只读 /hl/voices，导致用户在「形象定制」里建好的人物原声
 * （小杨总、小月）完全选不到，只剩一个 ready 的独立音色（山东丑梨）。
 * 注意：云端 TTS 只认 hlvoice-*；人物原声（charvoice:hlchar-*）须走 H3 audio_urls 参考。
 */
export interface CombinedVoiceOption {
  ref: string
  name: string
  audioUrl?: string
  isCharacterVoice: boolean
}

export function mergeVoiceLists(voicesPayload: unknown, charactersPayload: unknown): CombinedVoiceOption[] {
  const out: CombinedVoiceOption[] = []
  const vj = voicesPayload as {
    items?: Array<Record<string, unknown>>
    data?: { items?: Array<Record<string, unknown>> }
  } | null
  for (const it of vj?.data?.items ?? vj?.items ?? []) {
    const ref = String(it.voice_reference ?? it.id ?? '')
    if (!/^hlvoice-[A-Za-z0-9_-]+$/.test(ref)) continue
    const status = String(it.status ?? '')
    if (status !== '' && status !== 'ready') continue
    out.push({ ref, name: String(it.title ?? it.name ?? ref), isCharacterVoice: false })
  }
  const cj = charactersPayload as { items?: Array<Record<string, unknown>> } | null
  for (const it of cj?.items ?? []) {
    const charRef = String(it.character_reference ?? '')
    const audioUrl = typeof it.audio_url === 'string' && /^https?:\/\//.test(it.audio_url) ? it.audio_url : ''
    if (charRef === '' || audioUrl === '') continue
    out.push({
      ref: `charvoice:${charRef}`,
      name: `${String(it.name ?? '') || '未命名人物'}（形象定制原声）`,
      audioUrl,
      isCharacterVoice: true,
    })
  }
  return out
}

export async function fetchCombinedVoices(): Promise<CombinedVoiceOption[]> {
  const [voices, characters] = await Promise.all([
    fetch('/hl/voices').then(r => (r.ok ? r.json() : null)).catch(() => null),
    fetch('/hl/characters').then(r => (r.ok ? r.json() : null)).catch(() => null),
  ])
  return mergeVoiceLists(voices, characters)
}

/** 人物原声的派发指令：走 H3 audio_urls 原生音色参考，而非仅支持 hlvoice-* 的 voice_studio。 */
export function characterVoiceDirective(name: string, audioUrl: string): string {
  return `⭐**用户已选定音色「${name}」（来自形象定制的人物原声）**：⛔ 禁止调 voice_studio（它只支持独立克隆音色）。`
    + `请在调 heightlab_video_generate 时把该人物原声公网 URL \`${audioUrl}\` 传入 \`audio_urls\`（并搭配至少 1 张画面/首帧参考图），`
    + '提示词台词用 <d>[Chinese]…</d> 让生成模型按该音色直接出声；合成时 heightlab_video_assemble 传 voice="segment"（保留各段音轨）。'
}
