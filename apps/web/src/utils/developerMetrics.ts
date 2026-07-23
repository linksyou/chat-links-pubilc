import type { ChatMessage } from '../api/chat'
import type { MessageRecord, SessionRecord } from '../db/chat'
import type {
  DeveloperMetricsState,
  DeveloperOverview,
  RequestMetricRecord,
  SessionMetricsSummary,
  UsageSnapshot
} from '../types/developerMetrics'
import { estimateMessagesTokens, estimateOutputTokens } from './tokenEstimate'

const STORAGE_KEY = 'chat-link-developer-metrics'
const MAX_REQUEST_RECORDS = 300

const defaultState: DeveloperMetricsState = {
  requests: []
}

function isBrowserEnvironment() {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined'
}

function readState(): DeveloperMetricsState {
  if (!isBrowserEnvironment()) {
    return { ...defaultState }
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return { ...defaultState }
    }

    const parsed = JSON.parse(raw) as Partial<DeveloperMetricsState>
    return {
      requests: Array.isArray(parsed.requests) ? parsed.requests : []
    }
  } catch {
    return { ...defaultState }
  }
}

function writeState(state: DeveloperMetricsState) {
  if (!isBrowserEnvironment()) {
    return
  }

  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}

export function normalizeUsageWithEstimate(
  usage: UsageSnapshot,
  requestMessages: ChatMessage[],
  content: string,
  reasoningContent: string
): UsageSnapshot {
  if (usage.totalTokens !== null || usage.inputTokens !== null || usage.outputTokens !== null) {
    return usage
  }

  const inputTokens = estimateMessagesTokens(requestMessages)
  const outputTokens = estimateOutputTokens(content, reasoningContent)

  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    promptTokens: inputTokens,
    completionTokens: outputTokens,
    estimated: true
  }
}

export function recordRequestMetric(record: RequestMetricRecord) {
  const state = readState()
  state.requests = [record, ...state.requests].slice(0, MAX_REQUEST_RECORDS)
  writeState(state)
}

export function getDeveloperMetricsState(): DeveloperMetricsState {
  return readState()
}

export function clearDeveloperMetrics() {
  writeState({ ...defaultState })
}

function round(value: number): number {
  return Number(value.toFixed(2))
}

export function getDeveloperOverview(): DeveloperOverview {
  const requests = readState().requests
  const requestCount = requests.length
  const successCount = requests.filter((item) => item.status === 'success').length
  const errorCount = requests.filter((item) => item.status === 'error').length
  const stoppedCount = requests.filter((item) => item.status === 'stopped').length
  const totalInputTokens = requests.reduce((sum, item) => sum + (item.usage.inputTokens ?? 0), 0)
  const totalOutputTokens = requests.reduce((sum, item) => sum + (item.usage.outputTokens ?? 0), 0)
  const totalTokens = requests.reduce((sum, item) => sum + (item.usage.totalTokens ?? 0), 0)
  const totalDurationMs = requests.reduce((sum, item) => sum + item.durationMs, 0)
  const latencySamples = requests
    .map((item) => item.firstChunkLatencyMs)
    .filter((item): item is number => item !== null)
  const lastCompletedAt = requests[0]?.completedAt ?? null

  return {
    requestCount,
    successCount,
    errorCount,
    stoppedCount,
    successRate: requestCount === 0 ? 0 : round((successCount / requestCount) * 100),
    totalInputTokens,
    totalOutputTokens,
    totalTokens,
    averageDurationMs: requestCount === 0 ? 0 : round(totalDurationMs / requestCount),
    averageFirstChunkLatencyMs:
      latencySamples.length === 0
        ? 0
        : round(latencySamples.reduce((sum, item) => sum + item, 0) / latencySamples.length),
    lastCompletedAt
  }
}

function estimateSessionMessageTokens(messages: MessageRecord[]): number {
  return messages.reduce((sum, message) => {
    return sum + estimateOutputTokens(message.content, message.reasoningContent ?? '')
  }, 0)
}

export function getSessionMetricsSummaries(
  sessions: SessionRecord[],
  messagesBySessionId: Record<string, MessageRecord[]>,
  branchCountBySessionId: Record<string, number>,
  activePathMessagesBySessionId: Record<string, MessageRecord[]>
): SessionMetricsSummary[] {
  const requests = readState().requests
  const titleBySessionId = new Map(sessions.map((session) => [session.id, session.title]))

  return sessions
    .map((session) => {
      const sessionRequests = requests.filter((item) => item.sessionId === session.id)
      const messages = messagesBySessionId[session.id] ?? []
      const activePathMessages = activePathMessagesBySessionId[session.id] ?? []

      return {
        sessionId: session.id,
        title: titleBySessionId.get(session.id) ?? 'Unknown Session',
        requestCount: sessionRequests.length,
        totalInputTokens: sessionRequests.reduce((sum, item) => sum + (item.usage.inputTokens ?? 0), 0),
        totalOutputTokens: sessionRequests.reduce((sum, item) => sum + (item.usage.outputTokens ?? 0), 0),
        totalTokens: sessionRequests.reduce((sum, item) => sum + (item.usage.totalTokens ?? 0), 0),
        messageCount: messages.length,
        branchCount: branchCountBySessionId[session.id] ?? 0,
        activePathTokens: estimateSessionMessageTokens(activePathMessages),
        lastActiveAt: sessionRequests[0]?.completedAt ?? null
      }
    })
    .sort((left, right) => right.totalTokens - left.totalTokens || right.requestCount - left.requestCount)
}

export function exportDeveloperMetricsJson(): string {
  return JSON.stringify(readState(), null, 2)
}
