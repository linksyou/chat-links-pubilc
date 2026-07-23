import type { WorkspaceDiffLine } from '../../composables/workspace-change'

export interface CollapsedWorkspaceDiffRow {
  type: 'collapsed'
  count: number
}

export type WorkspaceDiffDisplayRow = WorkspaceDiffLine | CollapsedWorkspaceDiffRow

export function createWorkspaceDiffDisplayRows(
  lines: WorkspaceDiffLine[],
  contextLines = 1
): WorkspaceDiffDisplayRow[] {
  if (lines.length === 0) return []

  const context = Math.max(0, Math.floor(contextLines))
  const hasChanges = lines.some((line) => line.type !== 'context')
  if (!hasChanges) return [{ type: 'collapsed', count: lines.length }]

  const rows: WorkspaceDiffDisplayRow[] = []
  let index = 0

  while (index < lines.length) {
    if (lines[index]?.type !== 'context') {
      rows.push(lines[index]!)
      index += 1
      continue
    }

    const start = index
    while (index < lines.length && lines[index]?.type === 'context') index += 1
    const run = lines.slice(start, index)
    const hasChangeBefore = start > 0
    const hasChangeAfter = index < lines.length

    if (!hasChangeBefore) {
      const kept = run.slice(Math.max(0, run.length - context))
      const hiddenCount = run.length - kept.length
      if (hiddenCount > 0) rows.push({ type: 'collapsed', count: hiddenCount })
      rows.push(...kept)
      continue
    }

    if (!hasChangeAfter) {
      const kept = run.slice(0, context)
      rows.push(...kept)
      const hiddenCount = run.length - kept.length
      if (hiddenCount > 0) rows.push({ type: 'collapsed', count: hiddenCount })
      continue
    }

    if (run.length <= context * 2) {
      rows.push(...run)
      continue
    }

    rows.push(...run.slice(0, context))
    rows.push({ type: 'collapsed', count: run.length - context * 2 })
    rows.push(...run.slice(run.length - context))
  }

  return rows
}
