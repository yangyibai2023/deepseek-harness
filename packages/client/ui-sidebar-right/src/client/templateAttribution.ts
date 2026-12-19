/**
 * ⭐O548（1219）：模板归属单一权威源已迁到 `@deepseek-ai/dsh-client-ui-conversation/client`
 * （`templateAttribution.ts`），使 ui-chat / ui-tool / TodoPanel 等下游也能共用同一套
 * 「这个会话属于哪个模板」判定，而不是各自复制映射表。
 * 本文件只做 re-export，保持既有导入路径与门禁断言（O190/O206）不变。
 */
export {
  AGENT_BY_TEMPLATE,
  AGENT_BY_SNAPSHOT,
  agentOfDraft,
  agentOfWorkflow,
  inferSessionAgent,
  TITLE_BY_AGENT,
  CONSOLE_TITLE_FALLBACK,
  consoleTitleOf,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
export type { SessionStateLike, InferredAgent } from '@deepseek-ai/dsh-client-ui-conversation/client'
