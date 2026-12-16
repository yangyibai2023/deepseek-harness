/** 协议全文弹窗（2026-11-01；1217 重做：Portal 到 body + 遮罩固定、仅协议正文内部滚动）。
 * ⚠️ 必须 createPortal 到 document.body：调用方（PlanUpgrade overlay）带
 * backdrop-filter:blur，会让后代 position:fixed 退化为相对该 overlay 的内容定位 →
 * 遮罩跟着页面滚、弹窗被截断（1217 用户实测「黑底能滑动/显示一半」根因）。 */
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import css from './AgreementModal.module.css'
import { MEMBER_AGREEMENT_BODY, MEMBER_AGREEMENT_TITLE } from './MemberAgreement.ts'

export interface AgreementModalProps {
  close: () => void
  /** 点「我已阅读并同意」：确认同意并关闭（未传时等同 close，兼容旧调用）。 */
  onAccept?: () => void
}

export function AgreementModal({ close, onAccept }: AgreementModalProps): React.ReactElement {
  const overlayRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  /* 滚轮在遮罩/黑底上不得穿透到下层；仅协议正文内部可滚，滚到顶/底不传滚动链。 */
  useEffect(() => {
    const overlay = overlayRef.current
    if (overlay === null) return
    const onWheel = (event: WheelEvent): void => {
      const body = bodyRef.current
      const target = event.target as Node | null
      if (body !== null && target !== null && body.contains(target)) {
        const scrollable = body.scrollHeight > body.clientHeight + 1
        if (!scrollable) { event.preventDefault(); return }
        const atTop = body.scrollTop <= 0 && event.deltaY < 0
        const atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 1 && event.deltaY > 0
        if (atTop || atBottom) event.preventDefault()
        return
      }
      event.preventDefault()
    }
    overlay.addEventListener('wheel', onWheel, { passive: false })
    return () => { overlay.removeEventListener('wheel', onWheel) }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [close])

  return createPortal(
    <div
      ref={overlayRef}
      className={css.overlay}
      data-agreement-overlay=""
      role="dialog"
      aria-modal="true"
      aria-label={MEMBER_AGREEMENT_TITLE}
      onClick={close}
    >
      <div className={css.card} onClick={(event) => { event.stopPropagation() }}>
        <div className={css.header}>
          <h2 className={css.title}>{MEMBER_AGREEMENT_TITLE}</h2>
          <button type="button" aria-label="关闭" className={css.close} onClick={close}>×</button>
        </div>
        <div ref={bodyRef} className={css.body} data-agreement-body="">{MEMBER_AGREEMENT_BODY}</div>
        <div className={css.footer}>
          <button type="button" className={css.readBtn} onClick={onAccept ?? close}>我已阅读并同意</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
