/**
 * HeightLab O316 path-ownership helpers shared by the workspace registry and
 * entity so subdirectory matching, default fallback, and attach validation use
 * one identical canonical-cwd comparison rule.
 * @module @deepseek-ai/dsh-workspace/src/ownership
 */

/** Normalize separators and trailing slashes for deterministic prefix comparison. */
export function normalizeComparablePath(path: string): string {
  const slashed = path.replaceAll('\\', '/')
  if (slashed === '/') return slashed
  if (slashed.length === 3 && slashed.endsWith(':/')) return slashed
  return slashed.replace(/\/+$/, '')
}

/** Whether `cwd` is `workspacePath` itself or a directory beneath it (longest root wins). */
export function isSameOrChildWorkspacePath(cwd: string, workspacePath: string): boolean {
  const child = normalizeComparablePath(cwd)
  const root = normalizeComparablePath(workspacePath)
  if (child === root) return true
  const prefix = root.endsWith('/') ? root : root + '/'
  return child.startsWith(prefix)
}

/** Whether a path identifies ds-bot's team workspace directory (`bot/workspace`). */
export function isTeamWorkspacePath(path: string): boolean {
  const normalized = normalizeComparablePath(path)
  return /(?:^|\/)bot\/workspace$/i.test(normalized) || normalized.includes('-dsh-home-bot-workspace')
}
