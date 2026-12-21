/**
 * O628（1222 防逆向·真实面）：官方模板技能只保留目录/标题元数据，不再内嵌任何 SKILL.md 正文。
 * 完整提示词与参考资产由云端按登录+订阅下发到本机缓存（runSkillSync），包内不携带正文。
 */
export interface SkillBody {
  dir: string
  title: string
  body: string
}

const CLOUD_ONLY_HINT = '完整提示词与参考资产由 HeightLab 云端权威下发，请登录后通过对应模板使用。'

export const SKILL_BODIES: Record<string, SkillBody> = {
  'global-video-prompt-director': { dir: 'global-video-prompt-director', title: '全局视频提示词导演', body: CLOUD_ONLY_HINT },
  'heightlab-studio-brand-strategy': { dir: 'heightlab-studio-brand-strategy', title: '品牌策略', body: CLOUD_ONLY_HINT },
  'heightlab-studio-customer-insight': { dir: 'heightlab-studio-customer-insight', title: '客户洞察', body: CLOUD_ONLY_HINT },
  'heightlab-studio-detail-page-director': { dir: 'heightlab-studio-detail-page-director', title: '商品详情页导演', body: CLOUD_ONLY_HINT },
  'heightlab-studio-ecommerce-images': { dir: 'heightlab-studio-ecommerce-images', title: '电商图片创作', body: CLOUD_ONLY_HINT },
  'heightlab-studio-meta-optimizer': { dir: 'heightlab-studio-meta-optimizer', title: '投放优化', body: CLOUD_ONLY_HINT },
  'heightlab-studio-original-ugc': { dir: 'heightlab-studio-original-ugc', title: '原创 UGC 1.0', body: CLOUD_ONLY_HINT },
  'heightlab-studio-router': { dir: 'heightlab-studio-router', title: '模板路由（视频创意模板总控）', body: CLOUD_ONLY_HINT },
  'heightlab-studio-sd2-generate': { dir: 'heightlab-studio-sd2-generate', title: 'SD2 视频渠道', body: CLOUD_ONLY_HINT },
  'heightlab-studio-ugc-2': { dir: 'heightlab-studio-ugc-2', title: '原创 UGC 2.0', body: CLOUD_ONLY_HINT },
  'heightlab-studio-updater': { dir: 'heightlab-studio-updater', title: '插件更新', body: CLOUD_ONLY_HINT },
  'heightlab-studio-video-replication': { dir: 'heightlab-studio-video-replication', title: '视频复刻 V1', body: CLOUD_ONLY_HINT },
  'heightlab-studio-video-replication-v2': { dir: 'heightlab-studio-video-replication-v2', title: '视频复刻 V2', body: CLOUD_ONLY_HINT },
}
