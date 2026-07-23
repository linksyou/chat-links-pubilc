import type { ResponseMode, WebSearchMode } from '../api/chat'

export type RequestStatus = 'success' | 'error' | 'stopped'

export interface UsageSnapshot {
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  promptTokens: number | null
  completionTokens: number | null
  estimated: boolean
}

export interface RequestMetricRecord {
  id: string
  sessionId: string
  messageId: string
  model: string
  responseMode: ResponseMode
  webSearchMode: WebSearchMode
  hasAttachments: boolean
  status: RequestStatus
  startedAt: number
  firstChunkAt: number | null
  completedAt: number
  durationMs: number
  firstChunkLatencyMs: number | null
  chunkCount: number
  inputChars: number
  outputChars: number
  reasoningChars: number
  usage: UsageSnapshot
  errorMessage: string | null
}

export interface DeveloperMetricsState {
  requests: RequestMetricRecord[]
}

export interface DeveloperOverview {
  requestCount: number
  successCount: number
  errorCount: number
  stoppedCount: number
  successRate: number
  totalInputTokens: number
  totalOutputTokens: number
  totalTokens: number
  averageDurationMs: number
  averageFirstChunkLatencyMs: number
  lastCompletedAt: number | null
}

export interface SessionMetricsSummary {
  sessionId: string
  title: string
  requestCount: number
  totalInputTokens: number
  totalOutputTokens: number
  totalTokens: number
  messageCount: number
  branchCount: number
  activePathTokens: number
  lastActiveAt: number | null
}
