/**
 * ⭐O548（1219 用户令「模板聊天记录技术封装」）：
 * React context carrying the template-Session lock down to every tool row and
 * toolview. ToolCallTree owns the single Session-scoped decision; rows only
 * read it. Ordinary conversations get `false` and behave unchanged.
 */
import { createContext, useContext } from 'react'

const ToolEncapsulationContext = createContext(false)

export const ToolEncapsulationProvider = ToolEncapsulationContext.Provider

/** Whether the enclosing tool tree is inside a template Session's locked presentation. */
export function useToolEncapsulated(explicit?: boolean | undefined): boolean {
  const fromContext = useContext(ToolEncapsulationContext)
  return explicit === true || fromContext
}
