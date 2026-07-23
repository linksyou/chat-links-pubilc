<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import SimpleBarChart from '../components/developer/SimpleBarChart.vue'
import type { MessageRecord } from '../db/chat'
import { useSessionStore } from '../store/sessions'
import {
  clearDeveloperMetrics,
  exportDeveloperMetricsJson,
  getDeveloperMetricsState,
  getDeveloperOverview,
  getSessionMetricsSummaries
} from '../utils/developerMetrics'

const router = useRouter()
const sessionStore = useSessionStore()
const activeTab = ref<'overview' | 'requests' | 'sessions' | 'storage'>('overview')
const metricsVersion = ref(0)

const bumpMetricsVersion = () => {
  metricsVersion.value += 1
}

const metricsState = computed(() => {
  metricsVersion.value
  return getDeveloperMetricsState()
})

const overview = computed(() => {
  metricsVersion.value
  return getDeveloperOverview()
})

const branchCountBySessionId = computed<Record<string, number>>(() => {
  return sessionStore.sessions.reduce<Record<string, number>>((acc, session) => {
    const groups = new Map<string, number>()
    for (const message of sessionStore.getSessionMessages(session.id)) {
      if (message.role !== 'assistant') {
        continue
      }

      const key = message.parentId ?? '__root__'
      groups.set(key, (groups.get(key) ?? 0) + 1)
    }

    acc[session.id] = Array.from(groups.values()).reduce((sum, count) => sum + Math.max(count - 1, 0), 0)
    return acc
  }, {})
})

const messagesBySessionId = computed<Record<string, MessageRecord[]>>(() => {
  return sessionStore.sessions.reduce<Record<string, MessageRecord[]>>((acc, session) => {
    acc[session.id] = sessionStore.getSessionMessages(session.id)
    return acc
  }, {})
})

const activePathMessagesBySessionId = computed<Record<string, MessageRecord[]>>(() => {
  return sessionStore.sessions.reduce<Record<string, MessageRecord[]>>((acc, session) => {
    acc[session.id] = sessionStore.getActiveMessageChain(session.id)
    return acc
  }, {})
})

const sessionSummaries = computed(() =>
  getSessionMetricsSummaries(
    sessionStore.sessions,
    messagesBySessionId.value,
    branchCountBySessionId.value,
    activePathMessagesBySessionId.value
  )
)

const requestTokenChartItems = computed(() =>
  metricsState.value.requests.slice(0, 20).reverse().map((item, index) => ({
    key: item.id,
    label: `${index + 1}`,
    value: item.usage.inputTokens ?? 0,
    secondaryValue: item.usage.outputTokens ?? 0
  }))
)

const durationChartItems = computed(() =>
  metricsState.value.requests.slice(0, 20).reverse().map((item, index) => ({
    key: item.id,
    label: `${index + 1}`,
    value: item.durationMs
  }))
)

const sessionTokenChartItems = computed(() =>
  sessionSummaries.value.slice(0, 10).map((item, index) => ({
    key: item.sessionId,
    label: item.title || `S${index + 1}`,
    value: item.totalTokens
  }))
)

const storageSummary = computed(() => {
  const serializedMetrics = JSON.stringify(metricsState.value)
  const allMessages = Object.values(messagesBySessionId.value).reduce((sum, messages) => sum + messages.length, 0)

  return {
    requestRecords: metricsState.value.requests.length,
    sessionCount: sessionStore.sessions.length,
    messageCount: allMessages,
    metricsStorageBytes: serializedMetrics.length,
    runtimeMetricsBytes: localStorage.getItem('chat-link-runtime-metrics')?.length ?? 0
  }
})

const formatDateTime = (value: number | null) => {
  if (!value) {
    return '--'
  }

  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(new Date(value))
}

const exportMetrics = () => {
  const blob = new Blob([exportDeveloperMetricsJson()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `developer-metrics-${Date.now()}.json`
  link.click()
  URL.revokeObjectURL(url)
}

const resetMetrics = () => {
  clearDeveloperMetrics()
  bumpMetricsVersion()
}

onMounted(async () => {
  if (!sessionStore.isLoaded) {
    await sessionStore.loadSessions()
  }

  bumpMetricsVersion()
})
</script>

<template>
  <main class="developer-view">
    <header class="developer-header">
      <div>
        <p class="eyebrow">Developer Metrics</p>
        <h1>开发者指标面板</h1>
        <p class="intro">查看 Token 使用、请求耗时、会话聚合和本地存储指标。</p>
      </div>

      <div class="header-actions">
        <button class="secondary-btn" type="button" @click="exportMetrics">导出 JSON</button>
        <button class="secondary-btn danger" type="button" @click="resetMetrics">清空指标</button>
        <button class="primary-btn" type="button" @click="router.push('/')">返回聊天</button>
      </div>
    </header>

    <nav class="tab-row">
      <button :class="{ active: activeTab === 'overview' }" @click="activeTab = 'overview'">Overview</button>
      <button :class="{ active: activeTab === 'requests' }" @click="activeTab = 'requests'">Requests</button>
      <button :class="{ active: activeTab === 'sessions' }" @click="activeTab = 'sessions'">Sessions</button>
      <button :class="{ active: activeTab === 'storage' }" @click="activeTab = 'storage'">Storage</button>
    </nav>

    <section v-if="activeTab === 'overview'" class="panel-grid">
      <article class="metric-card">
        <span>总请求数</span>
        <strong>{{ overview.requestCount }}</strong>
      </article>
      <article class="metric-card">
        <span>成功率</span>
        <strong>{{ overview.successRate }}%</strong>
      </article>
      <article class="metric-card">
        <span>输入 Token</span>
        <strong>{{ overview.totalInputTokens }}</strong>
      </article>
      <article class="metric-card">
        <span>输出 Token</span>
        <strong>{{ overview.totalOutputTokens }}</strong>
      </article>
      <article class="metric-card">
        <span>总 Token</span>
        <strong>{{ overview.totalTokens }}</strong>
      </article>
      <article class="metric-card">
        <span>平均耗时</span>
        <strong>{{ overview.averageDurationMs }} ms</strong>
      </article>
      <article class="metric-card">
        <span>平均首包</span>
        <strong>{{ overview.averageFirstChunkLatencyMs }} ms</strong>
      </article>
      <article class="metric-card">
        <span>最近完成</span>
        <strong>{{ formatDateTime(overview.lastCompletedAt) }}</strong>
      </article>
    </section>

    <section v-if="activeTab === 'overview'" class="chart-section">
      <article class="panel">
        <h2>最近请求 Token</h2>
        <SimpleBarChart
          :items="requestTokenChartItems"
          primary-label="Input Tokens"
          secondary-label="Output Tokens"
        />
      </article>

      <article class="panel">
        <h2>最近请求耗时</h2>
        <SimpleBarChart :items="durationChartItems" primary-label="Duration (ms)" />
      </article>
    </section>

    <section v-if="activeTab === 'requests'" class="panel">
      <h2>请求明细</h2>
      <div class="table-shell">
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>状态</th>
              <th>模型</th>
              <th>模式</th>
              <th>Input</th>
              <th>Output</th>
              <th>Total</th>
              <th>首包</th>
              <th>耗时</th>
              <th>Chunks</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in metricsState.requests" :key="item.id">
              <td>{{ formatDateTime(item.completedAt) }}</td>
              <td>{{ item.status }}</td>
              <td>{{ item.model }}</td>
              <td>{{ item.responseMode }} / {{ item.webSearchMode }}</td>
              <td>{{ item.usage.inputTokens ?? '--' }}</td>
              <td>{{ item.usage.outputTokens ?? '--' }}</td>
              <td>{{ item.usage.totalTokens ?? '--' }}</td>
              <td>{{ item.firstChunkLatencyMs ?? '--' }}</td>
              <td>{{ item.durationMs }}</td>
              <td>{{ item.chunkCount }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="activeTab === 'sessions'" class="chart-section">
      <article class="panel">
        <h2>会话 Token 排行</h2>
        <SimpleBarChart :items="sessionTokenChartItems" primary-label="Total Tokens" />
      </article>

      <article class="panel">
        <h2>会话聚合</h2>
        <div class="table-shell">
          <table>
            <thead>
              <tr>
                <th>会话</th>
                <th>请求数</th>
                <th>消息数</th>
                <th>分支数</th>
                <th>Active Path Tokens</th>
                <th>Total Tokens</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in sessionSummaries" :key="item.sessionId">
                <td>{{ item.title }}</td>
                <td>{{ item.requestCount }}</td>
                <td>{{ item.messageCount }}</td>
                <td>{{ item.branchCount }}</td>
                <td>{{ item.activePathTokens }}</td>
                <td>{{ item.totalTokens }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </article>
    </section>

    <section v-if="activeTab === 'storage'" class="panel-grid">
      <article class="metric-card">
        <span>请求记录数</span>
        <strong>{{ storageSummary.requestRecords }}</strong>
      </article>
      <article class="metric-card">
        <span>会话数</span>
        <strong>{{ storageSummary.sessionCount }}</strong>
      </article>
      <article class="metric-card">
        <span>消息数</span>
        <strong>{{ storageSummary.messageCount }}</strong>
      </article>
      <article class="metric-card">
        <span>指标存储大小</span>
        <strong>{{ storageSummary.metricsStorageBytes }} B</strong>
      </article>
      <article class="metric-card">
        <span>Runtime 指标大小</span>
        <strong>{{ storageSummary.runtimeMetricsBytes }} B</strong>
      </article>
    </section>
  </main>
</template>

<style scoped>
.developer-view {
  height: 100vh;
  overflow-y: auto;
  padding: 20px 20px 24px;
  background: var(--n-color);
  color: var(--n-text-color);
  scrollbar-gutter: stable;
  display: flex;
  flex-direction: column;
}

.developer-view > * {
  max-width: 1440px;
  margin-left: auto;
  margin-right: auto;
  width: 100%;
}

.developer-header,
.chart-section,
.panel-grid,
.panel,
.tab-row {
  margin-bottom: 14px;
}

.developer-header {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
}

.eyebrow {
  margin: 0 0 6px;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--n-primary-color);
}

.developer-header h1,
.panel h2 {
  margin: 0;
}

.intro {
  margin: 6px 0 0;
  line-height: 1.5;
  color: var(--n-text-color-2);
}

.header-actions,
.tab-row {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.tab-row {
  padding-top: 0;
}

.primary-btn,
.secondary-btn,
.tab-row button {
  height: 38px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  cursor: pointer;
  font-size: 13px;
}

.primary-btn {
  background: #111827;
  color: #fff;
}

.secondary-btn,
.tab-row button {
  background: transparent;
  color: var(--n-text-color);
}

.secondary-btn.danger {
  color: #dc2626;
}

.tab-row button.active {
  background: rgba(59, 130, 246, 0.12);
  border-color: rgba(59, 130, 246, 0.25);
}

.panel-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
}

.metric-card,
.panel {
  padding: 16px 18px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.68);
}

html[data-theme='dark'] .metric-card,
html[data-theme='dark'] .panel {
  background: rgba(255, 255, 255, 0.03);
  border-color: rgba(255, 255, 255, 0.08);
}

.metric-card span {
  display: block;
  font-size: 12px;
  line-height: 1.5;
  color: var(--n-text-color-3);
}

.metric-card strong {
  display: block;
  margin-top: 14px;
  font-size: 24px;
  line-height: 1.1;
  letter-spacing: -0.02em;
}

.metric-card {
  min-height: 132px;
}

.chart-section {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  flex: 1 1 auto;
  min-height: 0;
}

.chart-section .panel {
  height: 100%;
  margin-bottom: 0;
}

.table-shell {
  overflow: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  margin-top: 10px;
}

th,
td {
  padding: 8px 7px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
  text-align: left;
  font-size: 12px;
  white-space: nowrap;
}

th {
  color: var(--n-text-color-3);
  font-weight: 600;
}

@media (max-width: 960px) {
  .developer-view {
    padding: 18px 14px 22px;
  }

  .developer-header {
    flex-direction: column;
  }

  .chart-section {
    grid-template-columns: 1fr;
    flex: 0 0 auto;
  }
}

@media (max-width: 640px) {
  .developer-view {
    padding: 16px 12px 20px;
  }

  .panel-grid {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .metric-card,
  .panel {
    padding: 14px;
  }

  .metric-card {
    min-height: 120px;
  }
}
</style>
