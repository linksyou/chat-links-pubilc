import { describe, expect, it } from 'vitest'
import type { AgentStepRecord } from '../src/db/chat'
import {
  formatCodingActivityDetail,
  formatCodingActivityLabel,
  formatAgentStepLabel,
  formatAgentStepMeta,
  getCodingActivitySteps
} from '../src/components/chat/agent-step-display'

function step(overrides: Partial<AgentStepRecord>): AgentStepRecord {
  return {
    id: 'step-1',
    runId: 'run-1',
    stepIndex: 0,
    type: 'tool_call',
    toolName: null,
    status: 'running',
    latencyMs: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  }
}

describe('Workspace AgentStep display', () => {
  it('shows one compact coding activity per workspace tool call', () => {
    const steps = [
      step({ id: 'read-call', stepIndex: 0, toolName: 'workspace_read', input: { path: 'src/app.ts' } }),
      step({ id: 'read-result', stepIndex: 1, type: 'tool_result', toolName: 'workspace_read', status: 'completed' }),
      step({ id: 'web-call', stepIndex: 2, toolName: 'web_research' }),
      step({ id: 'write-call', stepIndex: 3, toolName: 'workspace_write', input: { path: 'src/app.ts' } })
    ]

    expect(getCodingActivitySteps(steps).map((item) => item.id)).toEqual(['read-call', 'write-call'])
    expect(formatCodingActivityLabel(steps[0]!)).toBe('正在读取文件')
    expect(formatCodingActivityLabel(steps[3]!)).toBe('等待确认修改')
    expect(formatCodingActivityDetail(steps[3]!)).toBe('src/app.ts')
  })

  it('keeps only the most recent coding activities', () => {
    const steps = Array.from({ length: 7 }, (_, index) => step({
      id: `step-${index}`,
      stepIndex: index,
      toolName: 'workspace_read',
      input: { path: `src/${index}.ts` }
    }))

    expect(getCodingActivitySteps(steps).map((item) => item.id)).toEqual([
      'step-2',
      'step-3',
      'step-4',
      'step-5',
      'step-6'
    ])
  })

  it('shows active read, search, and approval states', () => {
    expect(formatAgentStepLabel(step({ toolName: 'workspace_read' }))).toBe('正在读取')
    expect(formatAgentStepLabel(step({ toolName: 'workspace_search' }))).toBe('正在搜索')
    expect(formatAgentStepLabel(step({ toolName: 'workspace_write' }))).toBe('等待批准')
  })

  it('shows completed line counts without file content', () => {
    const completed = step({
      type: 'tool_result',
      toolName: 'workspace_write',
      status: 'completed',
      output: { path: 'src/app.ts', additions: 4, deletions: 2, sha256: 'a'.repeat(64) }
    })

    expect(formatAgentStepLabel(completed)).toBe('已修改')
    expect(formatAgentStepMeta(completed)).toBe('+4/-2')
    expect(formatAgentStepMeta(completed)).not.toContain('src/app.ts')
  })

  it('distinguishes rejection and hash conflicts', () => {
    expect(formatAgentStepLabel(step({
      type: 'tool_result',
      toolName: 'workspace_write',
      status: 'error',
      output: { code: 'USER_REJECTED' }
    }))).toBe('修改被拒绝')
    expect(formatAgentStepLabel(step({
      type: 'tool_result',
      toolName: 'workspace_write',
      status: 'error',
      output: { code: 'FILE_CONFLICT' }
    }))).toBe('修改发生冲突')
  })
})
