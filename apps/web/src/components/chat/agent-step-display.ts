import type { AgentStepRecord } from '../../db/chat'

type AgentStep = Pick<AgentStepRecord, 'type' | 'toolName' | 'status' | 'output'>

type CodingActivityStep = Pick<
  AgentStepRecord,
  'id' | 'type' | 'toolName' | 'status' | 'input' | 'output' | 'latencyMs'
>

const WORKSPACE_TOOL_NAMES = new Set([
  'workspace_list',
  'workspace_read',
  'workspace_search',
  'workspace_write'
])

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function workspaceWriteErrorLabel(output: unknown) {
  const code = asRecord(output)?.code
  if (code === 'USER_REJECTED') return '修改被拒绝'
  if (code === 'FILE_CONFLICT') return '修改发生冲突'
  return '修改失败'
}

export function formatAgentStepLabel(step: AgentStep) {
  if (step.toolName === 'workspace_read') return '正在读取'
  if (step.toolName === 'workspace_search') return '正在搜索'
  if (step.toolName === 'workspace_write') {
    if (step.status === 'error') return workspaceWriteErrorLabel(step.output)
    if (step.type === 'tool_call' && step.status === 'running') return '等待批准'
    if (step.type === 'tool_result' && step.status === 'completed') return '已修改'
    return '正在修改'
  }
  if (step.type === 'tool_call') return `调用 ${step.toolName ?? '工具'}`
  if (step.type === 'tool_result') return '找到片段'
  if (step.type === 'final') return '生成最终回答'
  if (step.type === 'thought') return '正在检索知识库'
  return 'Agent 步骤'
}

export function formatAgentStepMeta(step: AgentStep & Pick<AgentStepRecord, 'latencyMs'>) {
  const parts: string[] = []
  const output = asRecord(step.output)

  if (step.toolName === 'workspace_write' && step.status === 'completed') {
    const additions = Number(output?.additions)
    const deletions = Number(output?.deletions)
    if (Number.isFinite(additions) && Number.isFinite(deletions)) {
      parts.push(`+${additions}/-${deletions}`)
    }
  }

  if (output && 'resultCount' in output) {
    const resultCount = Number(output.resultCount)
    if (Number.isFinite(resultCount)) parts.push(`找到 ${resultCount} 个片段`)
  }
  if (step.latencyMs !== null) parts.push(`${step.latencyMs}ms`)
  return parts.join(' · ')
}

export function getCodingActivitySteps(steps: AgentStepRecord[], limit = 5) {
  return steps
    .filter(
      (step): step is AgentStepRecord & { toolName: string } =>
        step.type === 'tool_call' &&
        typeof step.toolName === 'string' &&
        WORKSPACE_TOOL_NAMES.has(step.toolName)
    )
    .slice(-limit)
}

export function formatCodingActivityLabel(step: CodingActivityStep) {
  if (step.status === 'error') {
    return step.toolName === 'workspace_write' ? workspaceWriteErrorLabel(step.output) : '操作失败'
  }

  const completed = step.status === 'completed'
  if (step.toolName === 'workspace_list') return completed ? '已查看项目结构' : '正在查看项目结构'
  if (step.toolName === 'workspace_read') return completed ? '已读取文件' : '正在读取文件'
  if (step.toolName === 'workspace_search') return completed ? '已搜索代码' : '正在搜索代码'
  if (step.toolName === 'workspace_write') return completed ? '已修改文件' : '等待确认修改'
  return completed ? '已完成操作' : '正在处理项目'
}

export function formatCodingActivityDetail(step: CodingActivityStep) {
  const input = asRecord(step.input)
  const detail =
    typeof input?.path === 'string'
      ? input.path || '.'
      : step.toolName === 'workspace_search' && typeof input?.query === 'string'
        ? input.query
        : ''

  return detail.trim().slice(0, 120)
}
