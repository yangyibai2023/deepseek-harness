/**
 * ⭐⭐O240 回归：聊天错误提示 → 人话映射（不透出内部英文/码/供应商细节）。
 */
import { describe, expect, it } from 'vitest'
import { heightlabFriendlyErrorCode, heightlabFriendlyErrorText } from '../src/client/chat/heightlab-friendly.ts'

describe('O240 错误提示人话映射', () => {
  it('流层原始英文错误 → 中文人话（不再原样英文透出）', () => {
    expect(heightlabFriendlyErrorText('DeepSeek Messages returned no content')).toBe('模型这次没有返回内容，请重新发送一次。')
    expect(heightlabFriendlyErrorText('DeepSeek Messages stream: delta/stop without an open block')).toBe('本轮遇到错误，请重试。')
    expect(heightlabFriendlyErrorText('DeepSeek Messages does not support response block redacted_thinking')).toBe('这次返回的内容暂不支持展示，请重新发送一次。')
    expect(heightlabFriendlyErrorText('DeepSeek Messages stream ended before message_stop')).toBe('本轮遇到错误，请重试。')
    // 「upstream」句已被既有规则归为通用上游不可用——仍是中文人话即可
    expect(heightlabFriendlyErrorText('Malformed response from upstream')).toBe('上游服务暂时不可用，请稍后重试。')
  })

  it('未知英文技术错误走最终兜底（绝不原样透出）', () => {
    expect(heightlabFriendlyErrorText('internal adapter failed with code XYZ')).toBe('本轮遇到错误，请重试。')
  })

  it('错误码 → 用户可读文案（可执行动作语义）', () => {
    expect(heightlabFriendlyErrorCode('RATE_LIMIT')).toBe('请求过于频繁，请稍后重试。')
    expect(heightlabFriendlyErrorCode('CONTEXT_WINDOW_EXCEEDED')).toBe('内容超出模型可处理范围，请精简后重试。')
    expect(heightlabFriendlyErrorCode('SERVER')).toBe('服务暂时不可用，请稍后重试。')
    expect(heightlabFriendlyErrorCode('EMPTY_RESPONSE')).toBe('本轮遇到错误，请重试。')
    expect(heightlabFriendlyErrorCode('SOMETHING_NEW')).toBeNull()
  })

  it('中文文案原样保留（不误伤正常提示）', () => {
    expect(heightlabFriendlyErrorText('请先登录后再使用此功能。')).toBe('请先登录后再使用此功能。')
  })
})
