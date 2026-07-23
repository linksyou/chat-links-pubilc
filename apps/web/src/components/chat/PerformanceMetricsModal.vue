<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { getRuntimeMetricsSnapshot, type RuntimeMetricsSnapshot } from '../../utils/metrics'

const emit = defineEmits<{
  (e: 'close'): void
}>()

const metrics = ref<RuntimeMetricsSnapshot>(getRuntimeMetricsSnapshot())
let refreshTimer: ReturnType<typeof setInterval> | null = null

function refreshMetrics() {
  metrics.value = getRuntimeMetricsSnapshot()
}

function formatTimestamp(value: string) {
  if (!value) {
    return '暂无数据'
  }

  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(new Date(value))
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    emit('close')
  }
}

const messageCards = computed(() => [
  {
    label: '消息总数',
    value: metrics.value.messageBaseline.totalMessages,
    description: '当前浏览器中所有会话累计保存的消息总条数。'
  },
  {
    label: '当前会话消息数',
    value: metrics.value.messageBaseline.activeSessionMessages,
    description: '当前选中会话下的全部消息数量，包含该会话中的分支历史。'
  },
  {
    label: '当前活跃路径消息数',
    value: metrics.value.messageBaseline.activePathMessages,
    description: '当前界面实际展示的消息路径长度，只统计当前分支。'
  },
  {
    label: '会话数量',
    value: metrics.value.messageBaseline.sessionCount,
    description: '当前已同步到前端状态的服务端聊天会话总数。'
  }
])

const markdownCards = computed(() => [
  {
    label: '最近一次渲染耗时',
    value: `${metrics.value.markdownBaseline.lastDurationMs} ms`,
    description: '最近一次 Markdown 转 HTML 的完整耗时。'
  },
  {
    label: '平均渲染耗时',
    value: `${metrics.value.markdownBaseline.averageDurationMs} ms`,
    description: '当前记录窗口中 Markdown 渲染的平均耗时。'
  },
  {
    label: '最大渲染耗时',
    value: `${metrics.value.markdownBaseline.maxDurationMs} ms`,
    description: '当前记录窗口中出现过的最高单次 Markdown 渲染耗时。'
  },
  {
    label: '渲染次数',
    value: metrics.value.markdownBaseline.renderCount,
    description: '已累计记录的 Markdown 渲染调用次数。'
  },
  {
    label: '最近输入字符数',
    value: metrics.value.markdownBaseline.lastInputChars,
    description: '最近一次渲染时传入的 Markdown 文本长度。'
  },
  {
    label: '最近输出字符数',
    value: metrics.value.markdownBaseline.lastOutputChars,
    description: '最近一次渲染后生成的 HTML 文本长度。'
  }
])

onMounted(() => {
  refreshMetrics()
  refreshTimer = window.setInterval(refreshMetrics, 1000)
  window.addEventListener('storage', refreshMetrics)
  window.addEventListener('focus', refreshMetrics)
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  if (refreshTimer) {
    window.clearInterval(refreshTimer)
  }

  window.removeEventListener('storage', refreshMetrics)
  window.removeEventListener('focus', refreshMetrics)
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div class="metrics-modal-backdrop" @click.self="emit('close')">
    <section class="metrics-modal" aria-modal="true" role="dialog">
      <header class="metrics-modal__header">
        <div>
          <p class="metrics-modal__eyebrow">性能指标</p>
          <h2>运行时数据面板</h2>
          <p class="metrics-modal__intro">
            这里展示消息基线与 Markdown 渲染性能，帮助我们快速判断当前数据规模和渲染成本。
          </p>
        </div>

        <div class="metrics-modal__actions">
          <button class="metrics-btn metrics-btn--primary" type="button" @click="emit('close')">
            关闭
          </button>
        </div>
      </header>

      <section class="metrics-section">
        <div class="metrics-section__title">
          <div>
            <h3>消息基线</h3>
            <p>反映本地数据规模和当前上下文长度。</p>
          </div>
          <span>更新时间：{{ formatTimestamp(metrics.messageBaseline.updatedAt) }}</span>
        </div>

        <div class="metrics-grid">
          <article v-for="card in messageCards" :key="card.label" class="metrics-card">
            <p class="metrics-card__label">{{ card.label }}</p>
            <p class="metrics-card__value">{{ card.value }}</p>
            <p class="metrics-card__desc">{{ card.description }}</p>
          </article>
        </div>
      </section>

      <section class="metrics-section">
        <div class="metrics-section__title">
          <div>
            <h3>Markdown 渲染性能</h3>
            <p>反映 Markdown 转 HTML 的耗时表现和最近一次输入规模。</p>
          </div>
          <span>更新时间：{{ formatTimestamp(metrics.markdownBaseline.updatedAt) }}</span>
        </div>

        <div class="metrics-grid">
          <article v-for="card in markdownCards" :key="card.label" class="metrics-card">
            <p class="metrics-card__label">{{ card.label }}</p>
            <p class="metrics-card__value">{{ card.value }}</p>
            <p class="metrics-card__desc">{{ card.description }}</p>
          </article>
        </div>
      </section>

    </section>
  </div>
</template>

<style scoped>
.metrics-modal-backdrop {
  position: absolute;
  inset: 0;
  z-index: 60;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 28px;
  background: rgba(15, 23, 42, 0.38);
  backdrop-filter: blur(10px);
}

.metrics-modal {
  width: min(1180px, 100%);
  max-height: min(88vh, 880px);
  overflow: auto;
  padding: 18px;
  border-radius: 24px;
  background:
    radial-gradient(circle at top left, rgba(170, 59, 255, 0.12), transparent 26%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.98), rgba(248, 249, 252, 0.98));
  border: 1px solid rgba(18, 24, 38, 0.08);
  box-shadow: 0 36px 72px rgba(15, 23, 42, 0.24);
  scrollbar-width: thin;
  scrollbar-color: rgba(148, 163, 184, 0.22) transparent;
}

html[data-theme='dark'] .metrics-modal {
  background:
    radial-gradient(circle at top left, rgba(170, 59, 255, 0.14), transparent 26%),
    linear-gradient(180deg, rgba(18, 19, 26, 0.98), rgba(13, 15, 21, 0.98));
  border-color: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .metrics-modal {
  scrollbar-color: rgba(148, 163, 184, 0.18) transparent;
}

.metrics-modal::-webkit-scrollbar {
  width: 8px;
}

.metrics-modal::-webkit-scrollbar-track {
  background: transparent;
}

.metrics-modal::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.2);
  border: 2px solid transparent;
  background-clip: padding-box;
}

.metrics-modal:hover::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.3);
  border: 2px solid transparent;
  background-clip: padding-box;
}

html[data-theme='dark'] .metrics-modal::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.16);
  border: 2px solid transparent;
  background-clip: padding-box;
}

html[data-theme='dark'] .metrics-modal:hover::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.24);
  border: 2px solid transparent;
  background-clip: padding-box;
}

.metrics-modal__header {
  display: flex;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 14px;
}

.metrics-modal__eyebrow {
  margin: 0 0 8px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--n-primary-color);
}

.metrics-modal__header h2 {
  margin: 0;
  font-size: clamp(20px, 3vw, 28px);
  line-height: 1.12;
  letter-spacing: -0.03em;
}

.metrics-modal__intro {
  margin: 10px 0 0;
  max-width: 720px;
  color: var(--n-text-color-2);
  font-size: 13px;
  line-height: 1.6;
}

.metrics-modal__actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.metrics-btn {
  min-height: 36px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid rgba(18, 24, 38, 0.08);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.2s ease,
    border-color 0.2s ease,
    color 0.2s ease,
    transform 0.18s ease;
}

.metrics-btn--primary {
  background: rgba(18, 24, 38, 0.86);
  border-color: rgba(18, 24, 38, 0.86);
  color: white;
}

.metrics-btn--secondary {
  background: rgba(255, 255, 255, 0.72);
  border-color: rgba(18, 24, 38, 0.1);
  color: var(--n-text-color);
}

html[data-theme='dark'] .metrics-btn--secondary {
  background: rgba(255, 255, 255, 0.04);
  border-color: rgba(255, 255, 255, 0.1);
}

html[data-theme='dark'] .metrics-btn--primary {
  background: rgba(255, 255, 255, 0.92);
  border-color: rgba(255, 255, 255, 0.92);
  color: #111827;
}

.metrics-btn:hover {
  transform: translateY(-1px);
}

.metrics-btn--secondary:hover {
  background: rgba(255, 255, 255, 0.94);
  border-color: rgba(18, 24, 38, 0.16);
}

html[data-theme='dark'] .metrics-btn--secondary:hover {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(255, 255, 255, 0.14);
}

.metrics-section {
  margin-top: 14px;
  padding: 16px;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.68);
  border: 1px solid rgba(18, 24, 38, 0.08);
}

html[data-theme='dark'] .metrics-section {
  background: rgba(255, 255, 255, 0.03);
  border-color: rgba(255, 255, 255, 0.08);
}

.metrics-section__title {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.metrics-section__title h3 {
  margin: 0;
  font-size: 18px;
  line-height: 1.2;
}

.metrics-section__title p {
  margin: 4px 0 0;
  color: var(--n-text-color-2);
  font-size: 12px;
  line-height: 1.55;
}

.metrics-section__title span {
  flex-shrink: 0;
  padding-top: 4px;
  font-size: 11px;
  color: var(--n-text-color-3);
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}

.metrics-card {
  min-height: 124px;
  padding: 14px;
  border-radius: 16px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.82), rgba(246, 247, 251, 0.82));
  border: 1px solid rgba(18, 24, 38, 0.08);
}

html[data-theme='dark'] .metrics-card {
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.03));
  border-color: rgba(255, 255, 255, 0.08);
}

.metrics-card__label {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  color: var(--n-text-color-2);
}

.metrics-card__value {
  margin: 8px 0 6px;
  font-size: clamp(20px, 2.6vw, 28px);
  line-height: 1.05;
  letter-spacing: -0.04em;
  font-weight: 800;
}

.metrics-card__desc {
  margin: 0;
  color: var(--n-text-color-2);
  font-size: 12px;
  line-height: 1.55;
}

@media (max-width: 720px) {
  .metrics-modal-backdrop {
    padding: 12px;
  }

  .metrics-modal {
    padding: 14px;
    border-radius: 22px;
  }

  .metrics-modal__header,
  .metrics-section__title {
    flex-direction: column;
  }

  .metrics-modal__actions {
    width: 100%;
  }

  .metrics-btn {
    flex: 1 1 0;
  }

  .metrics-card {
    min-height: 118px;
  }
}
</style>
