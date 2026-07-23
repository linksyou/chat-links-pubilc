export interface MessageBaselineSnapshot {
  totalMessages: number
  activeSessionMessages: number
  activePathMessages: number
  sessionCount: number
  activeSessionId: string | null
  updatedAt: string
}

export interface MarkdownRenderBaselineSnapshot {
  renderCount: number
  totalDurationMs: number
  averageDurationMs: number
  maxDurationMs: number
  lastDurationMs: number
  lastInputChars: number
  lastOutputChars: number
  updatedAt: string
}

export interface RuntimeMetricsSnapshot {
  messageBaseline: MessageBaselineSnapshot
  markdownBaseline: MarkdownRenderBaselineSnapshot
}

const STORAGE_KEY = 'chat-link-runtime-metrics'

const defaultMetrics: RuntimeMetricsSnapshot = {
  messageBaseline: {
    totalMessages: 0,
    activeSessionMessages: 0,
    activePathMessages: 0,
    sessionCount: 0,
    activeSessionId: null,
    updatedAt: ''
  },
  markdownBaseline: {
    renderCount: 0,
    totalDurationMs: 0,
    averageDurationMs: 0,
    maxDurationMs: 0,
    lastDurationMs: 0,
    lastInputChars: 0,
    lastOutputChars: 0,
    updatedAt: ''
  }
}

function isBrowserEnvironment() {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined'
}

function roundMetric(value: number) {
  return Number(value.toFixed(2))
}

function cloneDefaultMetrics(): RuntimeMetricsSnapshot {
  return {
    messageBaseline: { ...defaultMetrics.messageBaseline },
    markdownBaseline: { ...defaultMetrics.markdownBaseline }
  }
}

function readMetrics(): RuntimeMetricsSnapshot {
  if (!isBrowserEnvironment()) {
    return cloneDefaultMetrics()
  }

  const cachedMetrics = window.__CHATLINKS_RUNTIME_METRICS__
  if (cachedMetrics) {
    return cachedMetrics
  }

  try {
    const storedValue = localStorage.getItem(STORAGE_KEY)
    if (!storedValue) {
      return cloneDefaultMetrics()
    }

    const parsedMetrics = JSON.parse(storedValue) as Partial<RuntimeMetricsSnapshot>
    return {
      messageBaseline: {
        ...defaultMetrics.messageBaseline,
        ...parsedMetrics.messageBaseline
      },
      markdownBaseline: {
        ...defaultMetrics.markdownBaseline,
        ...parsedMetrics.markdownBaseline
      }
    }
  } catch {
    return cloneDefaultMetrics()
  }
}

function commitMetrics(metrics: RuntimeMetricsSnapshot) {
  if (!isBrowserEnvironment()) {
    return
  }

  window.__CHATLINKS_RUNTIME_METRICS__ = metrics

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(metrics))
  } catch {
    // Ignore quota and private mode errors so instrumentation never breaks chat.
  }
}

export function getRuntimeMetricsSnapshot() {
  return readMetrics()
}

export function recordMessageBaseline(
  snapshot: Omit<MessageBaselineSnapshot, 'updatedAt'>
) {
  const metrics = readMetrics()
  metrics.messageBaseline = {
    ...snapshot,
    updatedAt: new Date().toISOString()
  }
  commitMetrics(metrics)
}

export function recordMarkdownRenderMetric(
  durationMs: number,
  inputChars: number,
  outputChars: number
) {
  const metrics = readMetrics()
  const renderCount = metrics.markdownBaseline.renderCount + 1
  const totalDurationMs = roundMetric(metrics.markdownBaseline.totalDurationMs + durationMs)
  const lastDurationMs = roundMetric(durationMs)
  const maxDurationMs = roundMetric(Math.max(metrics.markdownBaseline.maxDurationMs, durationMs))

  metrics.markdownBaseline = {
    renderCount,
    totalDurationMs,
    averageDurationMs: roundMetric(totalDurationMs / renderCount),
    maxDurationMs,
    lastDurationMs,
    lastInputChars: inputChars,
    lastOutputChars: outputChars,
    updatedAt: new Date().toISOString()
  }

  commitMetrics(metrics)
}

declare global {
  interface Window {
    __CHATLINKS_RUNTIME_METRICS__?: RuntimeMetricsSnapshot
  }
}
