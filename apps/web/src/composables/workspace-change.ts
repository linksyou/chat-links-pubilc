import { diffLines } from 'diff'
import { ref } from 'vue'
import {
  WorkspaceToolError,
  throwIfWorkspaceCancelled,
  type PreparedWorkspaceWrite,
  type WorkspaceWriteOperation
} from './workspace-files.ts'

export type WorkspaceDiffLineType = 'context' | 'add' | 'remove'

export interface WorkspaceDiffLine {
  type: WorkspaceDiffLineType
  oldLine: number | null
  newLine: number | null
  content: string
}

export interface PendingWorkspaceChange {
  path: string
  operation: WorkspaceWriteOperation
  additions: number
  deletions: number
  lines: WorkspaceDiffLine[]
}

export type WorkspaceApprovalMode = 'ask' | 'full-access'

export interface AppliedWorkspaceChange extends PendingWorkspaceChange {
  id: string
  sessionId: string
  appliedAt: number
}

export function getSessionWorkspaceChanges(
  changes: AppliedWorkspaceChange[],
  sessionId: string | null | undefined
) {
  return sessionId ? changes.filter((change) => change.sessionId === sessionId) : []
}

function splitDiffLines(value: string) {
  if (!value) return []
  const lines = value.split(/\r\n|\n|\r/)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

export function createWorkspaceChange(
  prepared: PreparedWorkspaceWrite
): PendingWorkspaceChange {
  const lines: WorkspaceDiffLine[] = []
  let oldLine = 1
  let newLine = 1
  let additions = 0
  let deletions = 0

  for (const change of diffLines(prepared.oldContent, prepared.newContent)) {
    for (const content of splitDiffLines(change.value)) {
      if (change.added) {
        lines.push({ type: 'add', oldLine: null, newLine, content })
        newLine += 1
        additions += 1
      } else if (change.removed) {
        lines.push({ type: 'remove', oldLine, newLine: null, content })
        oldLine += 1
        deletions += 1
      } else {
        lines.push({ type: 'context', oldLine, newLine, content })
        oldLine += 1
        newLine += 1
      }
    }
  }

  return {
    path: prepared.path,
    operation: prepared.operation,
    additions,
    deletions,
    lines
  }
}

type ApprovalDecision = {
  resolve: () => void
  reject: (error: WorkspaceToolError) => void
  cleanup: () => void
}

export class WorkspaceChangeApprovalGate {
  readonly pendingChange = ref<PendingWorkspaceChange | null>(null)

  private active = false
  private decision: ApprovalDecision | null = null

  async run<TResult>(
    signal: AbortSignal,
    prepare: () => Promise<PendingWorkspaceChange>,
    apply: (change: PendingWorkspaceChange) => Promise<TResult>
  ): Promise<TResult> {
    if (this.active) {
      throw new WorkspaceToolError(
        'CHANGE_APPROVAL_PENDING',
        'Another workspace change is awaiting approval'
      )
    }

    this.active = true
    try {
      throwIfWorkspaceCancelled(signal)
      const change = await prepare()
      throwIfWorkspaceCancelled(signal)
      this.pendingChange.value = change
      await new Promise<void>((resolve, reject) => {
        const handleAbort = () => {
          const decision = this.decision
          if (!decision) return
          this.decision = null
          this.pendingChange.value = null
          decision.cleanup()
          reject(new WorkspaceToolError('WORKSPACE_CANCELLED', 'Workspace operation was cancelled'))
        }
        const cleanup = () => signal.removeEventListener('abort', handleAbort)
        this.decision = { resolve, reject, cleanup }
        signal.addEventListener('abort', handleAbort, { once: true })
        if (signal.aborted) handleAbort()
      })
      throwIfWorkspaceCancelled(signal)
      return await apply(change)
    } finally {
      this.decision?.cleanup()
      this.decision = null
      this.pendingChange.value = null
      this.active = false
    }
  }

  approve() {
    const decision = this.decision
    if (!decision) return
    this.decision = null
    this.pendingChange.value = null
    decision.cleanup()
    decision.resolve()
  }

  reject() {
    const decision = this.decision
    const change = this.pendingChange.value
    if (!decision || !change) return
    this.decision = null
    this.pendingChange.value = null
    decision.cleanup()
    decision.reject(
      new WorkspaceToolError('USER_REJECTED', `User rejected workspace change: ${change.path}`)
    )
  }
}

export async function runWorkspaceChange<TResult>(
  mode: WorkspaceApprovalMode,
  gate: WorkspaceChangeApprovalGate,
  signal: AbortSignal,
  prepare: () => Promise<PendingWorkspaceChange>,
  apply: (change: PendingWorkspaceChange) => Promise<TResult>
) {
  if (mode === 'full-access') {
    throwIfWorkspaceCancelled(signal)
    const change = await prepare()
    throwIfWorkspaceCancelled(signal)
    return { change, result: await apply(change) }
  }

  let approvedChange: PendingWorkspaceChange | null = null
  const result = await gate.run(
    signal,
    async () => {
      approvedChange = await prepare()
      return approvedChange
    },
    apply
  )
  if (!approvedChange) {
    throw new WorkspaceToolError('WORKSPACE_TOOL_FAILED', 'Approved workspace change was not available')
  }
  return { change: approvedChange, result }
}
