/**
 * ⭐O529：口播「场景 × 讲述方式」——与 services/mcp-tools/src/tools/kouboPresentation.ts 同一套结构参数。
 * 只描述人物调度 / 景别 / 机位 / 视线交流，不含任何品类词，也不与场景、调性耦合。
 */
export type KouboPresentationStyle = 'seated' | 'standing' | 'walking' | 'selfie'
export type KouboPresentationChoice = KouboPresentationStyle | 'auto'

export interface KouboPresentationProfile {
  id: KouboPresentationStyle
  name: string
  shotSize: '特写' | '中近景' | '半身' | '全身'
  faceHeightPct: readonly [number, number]
  headroomPct: number
  cameraHeight: '与眼同高' | '略俯' | '略仰'
  cameraMotion: 'static' | 'slow-push' | 'gimbal-follow' | 'handheld'
  gazeMode: 'lens-direct' | 'lens-with-demo-glance' | 'walking-lens'
  defaultAction: string
}

export const PRESENTATION_STYLES: readonly KouboPresentationProfile[] = [
  { id: 'seated', name: '坐姿对镜讲', shotSize: '中近景', faceHeightPct: [35, 45], headroomPct: 12, cameraHeight: '与眼同高', cameraMotion: 'static', gazeMode: 'lens-direct', defaultAction: '端坐面对镜头自然讲述，配合小幅自然手势' },
  { id: 'standing', name: '站姿讲解', shotSize: '半身', faceHeightPct: [18, 28], headroomPct: 15, cameraHeight: '与眼同高', cameraMotion: 'static', gazeMode: 'lens-with-demo-glance', defaultAction: '自然站立面对镜头讲解，手势舒展，演示产品时可自然看一眼产品后收回视线' },
  { id: 'walking', name: '边走边说', shotSize: '全身', faceHeightPct: [12, 22], headroomPct: 18, cameraHeight: '与眼同高', cameraMotion: 'gimbal-follow', gazeMode: 'walking-lens', defaultAction: '边自然行走边面对镜头讲述，步伐从容、头部稳定，视线看向镜头，背景随脚步自然后退' },
  { id: 'selfie', name: '手持自拍讲', shotSize: '中近景', faceHeightPct: [30, 42], headroomPct: 12, cameraHeight: '略俯', cameraMotion: 'handheld', gazeMode: 'lens-direct', defaultAction: '手持设备自拍视角面对镜头亲切讲述，带自然呼吸感微晃' },
] as const

const PROFILE_MAP: Record<KouboPresentationStyle, KouboPresentationProfile> = Object.fromEntries(
  PRESENTATION_STYLES.map(p => [p.id, p]),
) as Record<KouboPresentationStyle, KouboPresentationProfile>

export function isKouboPresentationChoice(v: unknown): v is KouboPresentationChoice {
  return v === 'auto' || (typeof v === 'string' && Object.prototype.hasOwnProperty.call(PROFILE_MAP, v))
}

export function resolvePresentationProfile(input: {
  style?: unknown
  action?: string
  bgPreset?: string
  bgCustom?: string
} = {}): KouboPresentationProfile {
  if (typeof input.style === 'string' && Object.prototype.hasOwnProperty.call(PROFILE_MAP, input.style)) {
    return PROFILE_MAP[input.style as KouboPresentationStyle]
  }
  const text = `${input.action ?? ''} ${input.bgCustom ?? ''} ${input.bgPreset ?? ''}`
  if (/自拍|手持|第一人称/.test(text)) return PROFILE_MAP.selfie
  if (/边走边|边走|行走|走路|漫步|逛|探店|巡店|街头/.test(text)) return PROFILE_MAP.walking
  if (/站着|站立|站姿|展厅|工厂|车间|白板|门店讲解/.test(text)) return PROFILE_MAP.standing
  return PROFILE_MAP.seated
}

function storyboardGazeShort(mode: KouboPresentationProfile['gazeMode']): string {
  if (mode === 'lens-with-demo-glance') return '面部朝向镜头、眼神明亮有自然眼神光（演示产品时可自然看向产品）'
  if (mode === 'walking-lens') return '行走中面部朝向镜头、视线看向镜头方向，步伐从容、头部稳定'
  return '双眼平视、瞳孔直视镜头正中心，上眼睑自然抬起、眼神明亮有自然眼神光'
}

export function buildPresentationStoryboardLine(profile: KouboPresentationProfile): string {
  const motionNote = profile.cameraMotion === 'gimbal-follow'
    ? '，稳定器跟拍构图、背景随步伐自然后退'
    : profile.cameraMotion === 'handheld' ? '，第一人称手持自拍视角' : ''
  return `【口播首帧构图与眼神硬约束】${profile.shotSize}${profile.id === 'seated' ? '（胸口以上）' : ''}，`
    + `人物面部占画面高度约 ${String(profile.faceHeightPct[0])}%–${String(profile.faceHeightPct[1])}%，`
    + `头顶留白不超过画面高度 ${String(profile.headroomPct)}%，机位${profile.cameraHeight}${motionNote}；`
    + `${storyboardGazeShort(profile.gazeMode)}，⛔ 不翻白眼、不半闭眼呆滞；`
    + '面部受光均匀柔和，背景与所选场景一致、不杂乱。'
}
