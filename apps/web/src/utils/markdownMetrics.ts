import type { RuntimeMetricsSnapshot as SharedRuntimeMetricsSnapshot } from './metrics'

const STORAGE_KEY = 'chat-link-runtime-metrics'

type MarkdownMetricsSnapshot = Pick<SharedRuntimeMetricsSnapshot, 'markdownBaseline'>
type StoredMetricsSnapshot = Partial<SharedRuntimeMetricsSnapshot> & MarkdownMetricsSnapshot

type MetricsWindow = Window & {
  __CHATLINKS_RUNTIME_METRICS__?: SharedRuntimeMetricsSnapshot
}

function isBrowserEnvironment() {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined'
}

function roundMetric(value: number) {
  return Number(value.toFixed(2))
}

function createDefaultMarkdownMetrics(): MarkdownMetricsSnapshot {
  return {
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
}

function readMetrics() {
  if (!isBrowserEnvironment()) {
    return createDefaultMarkdownMetrics()
  }

  const cachedMetrics = (window as MetricsWindow).__CHATLINKS_RUNTIME_METRICS__
  if (cachedMetrics) {
    return cachedMetrics
  }

  try {
    const storedValue = localStorage.getItem(STORAGE_KEY)
    if (!storedValue) {
      return createDefaultMarkdownMetrics()
    }

    return JSON.parse(storedValue) as StoredMetricsSnapshot
  } catch {
    return createDefaultMarkdownMetrics()
  }
}

function commitMetrics(metrics: StoredMetricsSnapshot) {
  if (!isBrowserEnvironment()) {
    return
  }

  const nextMetrics = {
    ...(window as MetricsWindow).__CHATLINKS_RUNTIME_METRICS__,
    ...metrics
  } as SharedRuntimeMetricsSnapshot

  ;(window as MetricsWindow).__CHATLINKS_RUNTIME_METRICS__ = nextMetrics

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextMetrics))
  } catch {
    // Ignore quota and private mode errors so instrumentation never breaks chat.
  }
}

export function recordMarkdownRenderMetric(
  durationMs: number,
  inputChars: number,
  outputChars: number
) {
  const metrics = readMetrics()
  const markdownBaseline = metrics.markdownBaseline ?? createDefaultMarkdownMetrics().markdownBaseline
  const renderCount = markdownBaseline.renderCount + 1
  const totalDurationMs = roundMetric(markdownBaseline.totalDurationMs + durationMs)
  const lastDurationMs = roundMetric(durationMs)
  const maxDurationMs = roundMetric(Math.max(markdownBaseline.maxDurationMs, durationMs))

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
