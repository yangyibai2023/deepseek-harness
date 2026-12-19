/**
 * HeightLab：模板大图预览（点击卡片放大）。
 *
 * 覆盖层展示模板大图 + 标题/说明；操作：
 * 「做同款」=直接发送开始（全联动：切专家 + 技能 + MCP + 模板标记）；
 * 「关闭」。
 */

import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Recommendation } from './HeightLabTemplates.ts'
import { templateThumb } from './HeightLabTemplates.ts'

/* ⭐O550 F2：模板大图预览改用设计系统 Modal（替代裸 fixed + 99999 黑底自绘层），
 * 与设置/技能/资产等弹窗同一套遮罩、圆角、按钮与关闭交互。 */
export function TemplatePreview({ item, onClose, onSame }: {
  item: Recommendation
  onClose: () => void
  onSame: () => void
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title={item.title}
      description={item.desc}
      closeLabel="关闭"
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>关闭</Button>
          <Button variant="primary" onClick={onSame}>做同款</Button>
        </>
      )}
    >
      <img
        src={templateThumb(item)}
        alt={item.title}
        style={{
          display: 'block',
          width: '100%',
          maxHeight: '52vh',
          objectFit: 'contain',
          borderRadius: 'var(--dsw-radius-lg, 12px)',
          background: 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.08))',
        }}
      />
    </Modal>
  )
}
