<script setup lang="ts">
import { NIcon } from 'naive-ui'
import { Copy, Refresh, Share, ThumbDown, ThumbUp } from '@vicons/tabler'
import { computed, ref, watch } from 'vue'
import type { ViewMessage } from './messageBubbleShared'
import { renderMarkdownToHtml } from '../../utils/markdown'
import { formatAttachmentSize, formatAttachmentType } from '../../utils/attachments'
import {
  formatCodingActivityDetail,
  formatCodingActivityLabel,
  getCodingActivitySteps
} from './agent-step-display'

const props = defineProps<{
  message: ViewMessage
  canRegenerate?: boolean
  disableBranchNavigation?: boolean
}>()

const emit = defineEmits<{
  (e: 'regenerate'): void
  (e: 'select-branch', messageId: string): void
}>()

const renderedHtml = ref('')
const isReasoningExpanded = ref(true)
// Keep transient UI feedback local to each assistant message action row.
const copyState = ref<'idle' | 'done'>('idle')
const shareState = ref<'idle' | 'done'>('idle')
const reaction = ref<'up' | 'down' | null>(null)
let renderTaskId = 0

const canUseMessageActions = computed(
  () => props.message.role === 'assistant' && props.message.content.trim().length > 0
)

const hasReasoningContent = computed(() => (props.message.reasoningContent?.trim().length ?? 0) > 0)
const attachments = computed(() => props.message.attachments ?? [])
const hasAttachments = computed(() => attachments.value.length > 0)
const agentSteps = computed(() => props.message.agentSteps ?? [])
const codingActivitySteps = computed(() => getCodingActivitySteps(agentSteps.value))
const showCodingProgress = computed(
  () => props.message.role === 'assistant' && props.message.status === 'streaming' && codingActivitySteps.value.length > 0
)
const citations = computed(() => props.message.citations ?? [])
const citationSource = (citation: NonNullable<ViewMessage['citations']>[number]) => {
  if (citation.pageStart == null) {
    return citation.title
  }
  if (citation.pageEnd != null && citation.pageEnd !== citation.pageStart) {
    return `${citation.title}，第 ${citation.pageStart}-${citation.pageEnd} 页`
  }
  return `${citation.title}，第 ${citation.pageStart} 页`
}

// const reasoningSummary = computed(() => {
//   if (props.message.status === 'streaming') {
//     return 'Thinking...'
//   }

//   return hasReasoningContent.value ? '思考链' : ''
// })

const branchState = computed(() =>
  props.message.role === 'assistant' ? props.message.branchState ?? null : null
)

const hasBranchNavigation = computed(() => (branchState.value?.total ?? 0) > 1)

const branchSummary = computed(() => {
  const state = branchState.value
  if (!state) {
    return ''
  }

  return `Branch ${state.currentIndex + 1} / ${state.total}`
})

// const branchHint = computed(() => {
//   const state = branchState.value
//   if (!state || state.total < 2) {
//     return ''
//   }

//   const alternateCount = state.total - 1
//   return `${alternateCount} alternate ${alternateCount === 1 ? 'reply' : 'replies'}`
// })

const canGoToPreviousBranch = computed(() => (branchState.value?.currentIndex ?? 0) > 0)
const canGoToNextBranch = computed(() => {
  const state = branchState.value
  return state ? state.currentIndex < state.total - 1 : false
})

const fallbackHtml = computed(() => {
  if (props.message.content) {
    return props.message.content
  }

  if (props.message.status === 'streaming') {
    return '<p>Thinking...</p>'
  }

  if (props.message.status === 'stopped') {
    return '<p>Generation stopped.</p>'
  }

  return ''
})

const reasoningText = computed(() => props.message.reasoningContent?.trim() ?? '')

const markActionDone = (state: typeof copyState) => {
  state.value = 'done'
  // Auto-reset the visual acknowledgement after a short delay.
  globalThis.setTimeout(() => {
    state.value = 'idle'
  }, 1600)
}

const copyResponse = async () => {
  if (!canUseMessageActions.value || !navigator.clipboard?.writeText) {
    return
  }

  try {
    await navigator.clipboard.writeText(props.message.content)
    markActionDone(copyState)
  } catch {
    // Keep the action silent if clipboard access is unavailable.
  }
}

const handleMarkdownClick = async (event: MouseEvent) => {
  const target = event.target
  if (!(target instanceof Element)) {
    return
  }

  const copyButton = target.closest('.code-block__copy')
  if (!(copyButton instanceof HTMLButtonElement)) {
    return
  }

  const rawCode = copyButton.dataset.code
  if (!rawCode || !navigator.clipboard?.writeText) {
    return
  }

  try {
    await navigator.clipboard.writeText(decodeURIComponent(rawCode))
    copyButton.dataset.copied = 'true'
    copyButton.textContent = 'Copied'
    globalThis.setTimeout(() => {
      copyButton.dataset.copied = 'false'
      copyButton.textContent = 'Copy'
    }, 1600)
  } catch {
    // Keep code block copy silent if clipboard access is unavailable.
  }
}

const shareResponse = async () => {
  if (!canUseMessageActions.value) {
    return
  }

  try {
    if (navigator.share) {
      await navigator.share({
        title: 'ChatLinks response',
        text: props.message.content
      })
    } else if (navigator.clipboard?.writeText) {
      // Fall back to clipboard on desktop where Web Share may be unavailable.
      await navigator.clipboard.writeText(props.message.content)
    } else {
      return
    }

    markActionDone(shareState)
  } catch {
    // Ignore cancelled shares and unsupported environments.
  }
}

const toggleReaction = (nextReaction: 'up' | 'down') => {
  reaction.value = reaction.value === nextReaction ? null : nextReaction
}

const selectAdjacentBranch = (offset: -1 | 1) => {
  const state = branchState.value
  if (!state) {
    return
  }

  const targetId = state.siblingIds[state.currentIndex + offset]
  if (!targetId) {
    return
  }

  emit('select-branch', targetId)
}

watch(
  () => [props.message.role, props.message.content, props.message.status] as const,
  async () => {
    const taskId = ++renderTaskId

    if (props.message.role !== 'assistant' && props.message.role !== 'system' && props.message.role !== 'tool') {
      renderedHtml.value = ''
      return
    }

    if (!props.message.content) {
      renderedHtml.value = fallbackHtml.value
      return
    }

    // Ignore slower async renders when the same bubble updates again mid-stream.
    const html = await renderMarkdownToHtml(props.message.content)
    if (taskId === renderTaskId) {
      renderedHtml.value = html
    }
  },
  { immediate: true }
)

watch(
  () => props.message.reasoningContent,
  (reasoningContent, previousValue) => {
    if (reasoningContent && reasoningContent !== previousValue) {
      isReasoningExpanded.value = true
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="message-bubble" :class="[message.role, message.status]">
    <div v-if="message.role === 'assistant'" class="avatar">AI</div>
    <div class="message-main">
      <div v-if="message.role === 'assistant' && hasReasoningContent" class="reasoning-panel">
        <button
          class="reasoning-toggle"
          type="button"
          :aria-expanded="isReasoningExpanded"
          @click="isReasoningExpanded = !isReasoningExpanded"
        >
          <span class="reasoning-toggle__title">思考</span>
          <!-- <span class="reasoning-toggle__summary">{{ reasoningSummary }}</span> -->
          <span class="reasoning-toggle__icon" :class="{ expanded: isReasoningExpanded }" aria-hidden="true">
            ▾
          </span>
        </button>

        <pre v-if="isReasoningExpanded" class="reasoning-content">{{ reasoningText }}</pre>
      </div>

      <div v-if="showCodingProgress" class="coding-activity" aria-live="polite">
        <div class="coding-activity__header">
          <span class="coding-activity__pulse" aria-hidden="true" />
          <span>正在处理项目</span>
        </div>
        <div class="agent-steps">
          <div
            v-for="step in codingActivitySteps"
            :key="step.id"
            class="agent-step"
            :class="[`agent-step--${step.status}`]"
          >
            <span class="agent-step__dot" aria-hidden="true" />
            <span class="agent-step__label">{{ formatCodingActivityLabel(step) }}</span>
            <code v-if="formatCodingActivityDetail(step)" class="agent-step__meta" :title="formatCodingActivityDetail(step)">
              {{ formatCodingActivityDetail(step) }}
            </code>
          </div>
        </div>
      </div>

      <div v-if="citations.length > 0" class="citation-row">
          <span
            v-for="(citation, index) in citations"
            :key="citation.chunkId"
            class="citation-chip"
            :title="`${citation.title} · score ${citation.score.toFixed(3)}`"
          >
            [{{ index + 1 }}] {{ citationSource(citation) }}
          </span>
      </div>

      <div
        v-if="message.role === 'assistant' || message.role === 'system' || message.role === 'tool'"
        class="content markdown-content"
        v-html="renderedHtml"
        @click="handleMarkdownClick"
      />
      <template v-else>
        <div v-if="hasAttachments" class="attachment-strip">
            <article
              v-for="attachment in attachments"
              :key="attachment.id"
              class="attachment-pill"
              :class="{ 'attachment-pill--pdf': attachment.kind === 'pdf', 'attachment-pill--image': attachment.kind === 'image' }"
            >
              <div class="attachment-pill__media">
                <img
                  v-if="attachment.kind === 'image' && attachment.previewUrl"
                  class="attachment-pill__image"
                  :src="attachment.previewUrl"
                  :alt="attachment.name"
                >
                <div v-else class="attachment-pill__pdf">
                  <div class="attachment-pill__pdf-icon">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path
                        d="M14 3H7.75C6.7835 3 6 3.7835 6 4.75V19.25C6 20.2165 6.7835 21 7.75 21H16.25C17.2165 21 18 20.2165 18 19.25V7L14 3Z"
                        stroke="currentColor"
                        stroke-width="1.7"
                        stroke-linejoin="round"
                      />
                      <path d="M14 3V7H18" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
                      <path
                        d="M9 16.5C10.2 14.1 10.9 12 11.1 10.2C11.5 12.1 12.3 13.9 13.5 15.5C14.1 16.3 14.8 17 15.6 17.6"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linecap="round"
                      />
                      <path d="M8.9 16.6C10.6 16.1 12.4 15.9 14.3 16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                    </svg>
                  </div>
                </div>
              </div>

              <div class="attachment-pill__body">
                <span class="attachment-pill__name">{{ attachment.name }}</span>
                <span class="attachment-pill__meta">
                  {{ formatAttachmentType(attachment.mimeType) }} {{ formatAttachmentSize(attachment.size) }}
                </span>
              </div>
            </article>
        </div>
        <div v-if="message.content" class="content">{{ message.content }}</div>
      </template>

      <div v-if="hasBranchNavigation" class="branch-panel">
        <div class="branch-meta">
          <span class="branch-badge">{{ branchSummary }}</span>
          <!-- <span class="branch-hint">{{ branchHint }}</span> -->
        </div>

        <div class="branch-rail">
          <button
            class="branch-nav-btn"
            type="button"
            aria-label="Previous branch"
            title="Previous branch"
            :disabled="disableBranchNavigation || !canGoToPreviousBranch"
            @click="selectAdjacentBranch(-1)"
          >
            <span aria-hidden="true">&larr;</span>
          </button>

          <div class="branch-track" aria-label="Assistant branches">
            <button
              v-for="(siblingId, index) in branchState?.siblingIds ?? []"
              :key="siblingId"
              class="branch-node"
              :class="{ active: index === branchState?.currentIndex }"
              type="button"
              :aria-label="`Switch to branch ${index + 1}`"
              :title="`Switch to branch ${index + 1}`"
              :disabled="disableBranchNavigation || index === branchState?.currentIndex"
              @click="emit('select-branch', siblingId)"
            />
          </div>

          <button
            class="branch-nav-btn"
            type="button"
            aria-label="Next branch"
            title="Next branch"
            :disabled="disableBranchNavigation || !canGoToNextBranch"
            @click="selectAdjacentBranch(1)"
          >
            <span aria-hidden="true">&rarr;</span>
          </button>
        </div>
      </div>

      <div v-if="message.role === 'assistant'" class="assistant-actions">
        <button
          class="action-btn"
          :class="{ active: copyState === 'done' }"
          type="button"
          aria-label="Copy response"
          title="Copy response"
          :disabled="!canUseMessageActions"
          @click="copyResponse"
        >
          <n-icon :size="20">
            <Copy />
          </n-icon>
        </button>

        <button
          class="action-btn action-btn--labelled"
          type="button"
          aria-label="Generate a new branch"
          title="Generate a new branch"
          :disabled="!canRegenerate"
          @click="emit('regenerate')"
        >
          <n-icon :size="20">
            <Refresh />
          </n-icon>
          <span class="action-btn__label">重新生成</span>
        </button>

        <button
          class="action-btn"
          :class="{ active: shareState === 'done' }"
          type="button"
          aria-label="Share response"
          title="Share response"
          :disabled="!canUseMessageActions"
          @click="shareResponse"
        >
          <n-icon :size="20">
            <Share />
          </n-icon>
        </button>

        <button
          class="action-btn"
          :class="{ active: reaction === 'up' }"
          type="button"
          aria-label="Like response"
          title="Like response"
          @click="toggleReaction('up')"
        >
          <n-icon :size="20">
            <ThumbUp />
          </n-icon>
        </button>

        <button
          class="action-btn"
          :class="{ active: reaction === 'down' }"
          type="button"
          aria-label="Dislike response"
          title="Dislike response"
          @click="toggleReaction('down')"
        >
          <n-icon :size="20">
            <ThumbDown />
          </n-icon>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.message-bubble {
  display: flex;
  gap: 16px;
  max-width: 100%;
}

.message-bubble.user {
  flex-direction: row-reverse;
  justify-content: flex-start;
}

.message-main {
  flex: 1;
  min-width: 0;
}

.message-bubble.user .message-main {
  flex: 0 1 auto;
  width: fit-content;
  max-width: min(80%, 680px);
  margin-left: auto;
}

.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background-color: var(--n-primary-color);
  color: white;
  display: flex;
  justify-content: center;
  align-items: center;
  font-weight: 700;
  font-size: 12px;
  flex-shrink: 0;
}

.content {
  flex: 1;
  padding: 12px 18px;
  font-size: 15px;
  line-height: 1.7;
  border-radius: 12px;
  box-sizing: border-box;
  white-space: pre-wrap;
  word-break: break-word;
}

.message-bubble.assistant .content {
  background: transparent;
  color: var(--n-text-color);
  padding: 8px 0;
}

.message-bubble.user .content {
  background: #f7f7f9;
  border: none;
  border-radius: 16px;
  display: inline-block;
  width: auto;
  max-width: 100%;
}

html[data-theme='dark'] .message-bubble.user .content {
  background: #2a2b32;
}

.attachment-strip {
  margin-bottom: 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.attachment-pill {
  display: flex;
  align-items: center;
  min-width: 0;
  max-width: min(100%, 304px);
  gap: 10px;
  padding: 6px;
  border-radius: 14px;
  background: linear-gradient(180deg, rgba(247, 247, 248, 0.96), rgba(240, 240, 242, 0.96));
  border: 1px solid rgba(15, 23, 42, 0.06);
}

.attachment-pill__media {
  flex: 0 0 54px;
  width: 54px;
  height: 54px;
  overflow: hidden;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.92);
}

.attachment-pill__image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.attachment-pill__pdf {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  background: rgba(255, 255, 255, 0.92);
}

.attachment-pill__pdf-icon {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  border: 1.5px solid rgba(17, 24, 39, 0.18);
  color: rgba(75, 85, 99, 0.9);
  display: flex;
  align-items: center;
  justify-content: center;
}

.attachment-pill__body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.attachment-pill__name {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #20242c;
}

.attachment-pill__meta {
  font-size: 11px;
  color: #9ca3af;
}

html[data-theme='dark'] .attachment-pill {
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.04));
  border-color: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .attachment-pill__media,
html[data-theme='dark'] .attachment-pill__pdf {
  background: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .attachment-pill__pdf-icon {
  border-color: rgba(226, 232, 240, 0.22);
  color: rgba(241, 245, 249, 0.88);
}

html[data-theme='dark'] .attachment-pill__name {
  color: #f8fafc;
}

html[data-theme='dark'] .attachment-pill__meta {
  color: rgba(226, 232, 240, 0.68);
}

.assistant-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
  margin-left: -6px;
}

.reasoning-panel {
  margin-bottom: 12px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 16px;
  background:
    linear-gradient(180deg, rgba(248, 250, 252, 0.96), rgba(243, 246, 251, 0.94)),
    radial-gradient(circle at top left, rgba(99, 102, 241, 0.08), transparent 42%);
  overflow: hidden;
}

.reasoning-toggle {
  width: 100%;
  border: none;
  background: transparent;
  color: inherit;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  cursor: pointer;
  text-align: left;
}

.reasoning-toggle__title {
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgba(17, 24, 39, 0.88);
}

.reasoning-toggle__summary {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--n-text-color-2);
}

.reasoning-toggle__icon {
  flex: 0 0 auto;
  margin-left: auto;
  color: var(--n-text-color-2);
  font-size: 18px;
  line-height: 1;
  transition: transform 0.18s ease;
}

.reasoning-toggle__icon.expanded {
  transform: rotate(180deg);
}

.reasoning-content {
  margin: 0;
  padding: 0 14px 14px;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: 'Fira Code', monospace;
  font-size: 12.5px;
  line-height: 1.65;
  color: rgba(17, 24, 39, 0.82);
  max-height: 320px;
  overflow: auto;
}

.coding-activity {
  margin-bottom: 12px;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  background: rgba(15, 23, 42, 0.025);
}

.coding-activity__header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  color: var(--n-text-color);
  font-size: 12px;
  font-weight: 700;
}

.coding-activity__pulse {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--n-primary-color);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--n-primary-color) 35%, transparent);
  animation: coding-pulse 1.4s ease-out infinite;
}

.agent-steps {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.agent-step {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  font-size: 12px;
  color: var(--n-text-color-2);
}

.agent-step__dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #94a3b8;
  flex: 0 0 auto;
}

.agent-step--completed .agent-step__dot {
  background: #16a34a;
}

.agent-step--error .agent-step__dot {
  background: #dc2626;
}

.agent-step__label {
  font-weight: 650;
  color: var(--n-text-color);
}

.agent-step__meta {
  margin-left: auto;
  max-width: min(50%, 360px);
  overflow: hidden;
  color: var(--n-text-color-3);
  font-family: 'Fira Code', monospace;
  font-size: 11px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@keyframes coding-pulse {
  70%, 100% { box-shadow: 0 0 0 6px transparent; }
}

.citation-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.citation-chip {
  max-width: 100%;
  padding: 4px 8px;
  border-radius: 999px;
  background: rgba(29, 114, 255, 0.08);
  color: #1d4ed8;
  font-size: 11px;
  font-weight: 650;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.branch-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 14px;
  padding: 10px 14px;
  border-radius: 16px;
  background: rgba(17, 19, 24, 0.035);
  border: 1px solid rgba(17, 19, 24, 0.08);
}

.branch-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.branch-badge {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  background: rgba(17, 19, 24, 0.08);
  color: rgba(17, 19, 24, 0.86);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.branch-hint {
  font-size: 12px;
  color: var(--n-text-color-2);
}

.branch-rail {
  display: flex;
  align-items: center;
  gap: 10px;
}

.branch-track {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.branch-node,
.branch-nav-btn {
  border: none;
  transition:
    transform 0.18s ease,
    background-color 0.2s ease,
    opacity 0.2s ease;
}

.branch-node {
  width: 28px;
  height: 10px;
  border-radius: 999px;
  background: rgba(17, 19, 24, 0.12);
  cursor: pointer;
}

.branch-node.active {
  background: color-mix(in srgb, var(--n-primary-color) 80%, white 20%);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--n-primary-color) 12%, transparent);
}

.branch-nav-btn {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  background: rgba(17, 19, 24, 0.06);
  color: var(--n-text-color-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 13px;
  font-weight: 700;
}

.branch-node:hover:not(:disabled),
.branch-nav-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  background: rgba(17, 19, 24, 0.12);
}

.branch-node:disabled,
.branch-nav-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.action-btn {
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: rgba(49, 51, 56, 0.66);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    color 0.2s ease,
    background-color 0.2s ease,
    transform 0.18s ease,
    opacity 0.2s ease;
}

.action-btn--labelled {
  width: auto;
  padding: 0 12px;
  gap: 8px;
}

.action-btn__label {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.01em;
}

.action-btn:hover:not(:disabled) {
  color: rgba(25, 27, 31, 0.92);
  background: rgba(17, 19, 24, 0.05);
  transform: translateY(-1px);
}

.action-btn:active:not(:disabled) {
  transform: translateY(0);
}

.action-btn:disabled {
  opacity: 0.34;
  cursor: default;
}

.action-btn.active {
  color: rgba(17, 19, 24, 0.92);
}

html[data-theme='dark'] .action-btn {
  color: rgba(232, 235, 242, 0.66);
}

html[data-theme='dark'] .reasoning-panel {
  border-color: rgba(255, 255, 255, 0.08);
  background:
    linear-gradient(180deg, rgba(16, 23, 37, 0.94), rgba(11, 18, 32, 0.94)),
    radial-gradient(circle at top left, rgba(96, 165, 250, 0.12), transparent 42%);
}

html[data-theme='dark'] .reasoning-toggle__title {
  color: rgba(241, 245, 249, 0.92);
}

html[data-theme='dark'] .reasoning-content {
  color: rgba(226, 232, 240, 0.82);
}

html[data-theme='dark'] .coding-activity {
  border-color: rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.035);
}

html[data-theme='dark'] .citation-chip {
  background: rgba(96, 165, 250, 0.14);
  color: #bfdbfe;
}

html[data-theme='dark'] .branch-panel {
  background: rgba(255, 255, 255, 0.035);
  border-color: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .branch-badge {
  background: rgba(255, 255, 255, 0.08);
  color: rgba(248, 249, 252, 0.94);
}

html[data-theme='dark'] .branch-node {
  background: rgba(255, 255, 255, 0.16);
}

html[data-theme='dark'] .branch-node.active {
  background: color-mix(in srgb, var(--n-primary-color) 72%, white 28%);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--n-primary-color) 16%, transparent);
}

html[data-theme='dark'] .branch-nav-btn {
  background: rgba(255, 255, 255, 0.08);
  color: rgba(232, 235, 242, 0.78);
}

html[data-theme='dark'] .action-btn:hover:not(:disabled) {
  color: rgba(248, 249, 252, 0.96);
  background: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .action-btn.active {
  color: rgba(248, 249, 252, 0.96);
}

.action-btn :deep(.n-icon) {
  display: block;
  line-height: 1;
}

.message-bubble.streaming .content::after {
  content: '';
  display: inline-block;
  width: 8px;
  height: 1em;
  margin-left: 4px;
  vertical-align: middle;
  background: currentColor;
  opacity: 0.7;
  animation: blink 1s steps(1) infinite;
}

.message-bubble.error .content {
  color: #d03050;
}

.message-bubble.stopped .content {
  color: var(--n-text-color-2);
}

@keyframes blink {
  50% {
    opacity: 0;
  }
}

.markdown-content {
  --markdown-block-gap: 16px;
  --markdown-muted: var(--n-text-color-2);
  --markdown-border: rgba(18, 24, 38, 0.08);
  --markdown-border-strong: rgba(18, 24, 38, 0.1);
  --markdown-surface: rgba(18, 24, 38, 0.035);
  --markdown-surface-strong: rgba(18, 24, 38, 0.055);
  --markdown-code-bg: linear-gradient(180deg, #111827 0%, #0b1220 100%);
  --markdown-code-border: rgba(15, 23, 42, 0.28);
  --markdown-code-header: rgba(9, 14, 26, 0.92);
  --markdown-code-header-border: rgba(148, 163, 184, 0.16);
  --markdown-code-shadow: 0 24px 40px rgba(15, 23, 42, 0.16);
  --markdown-code-text: #e5eefc;
  --markdown-code-scrollbar: rgba(148, 163, 184, 0.34);
  --markdown-inline-code-bg: rgba(18, 24, 38, 0.06);
  --markdown-link: var(--n-primary-color);
  white-space: normal;
  word-break: normal;
  overflow-wrap: anywhere;
}

html[data-theme='dark'] .markdown-content {
  --markdown-muted: var(--n-text-color-2);
  --markdown-border: rgba(255, 255, 255, 0.08);
  --markdown-border-strong: rgba(255, 255, 255, 0.11);
  --markdown-surface: rgba(255, 255, 255, 0.035);
  --markdown-surface-strong: rgba(255, 255, 255, 0.05);
  --markdown-code-bg: linear-gradient(180deg, #0b1120 0%, #070d18 100%);
  --markdown-code-border: rgba(148, 163, 184, 0.2);
  --markdown-code-header: rgba(4, 8, 18, 0.94);
  --markdown-code-header-border: rgba(148, 163, 184, 0.15);
  --markdown-code-shadow: 0 24px 40px rgba(2, 6, 23, 0.34);
  --markdown-code-text: #e2e8f0;
  --markdown-code-scrollbar: rgba(148, 163, 184, 0.38);
  --markdown-inline-code-bg: rgba(148, 163, 184, 0.14);
  --markdown-link: #c38cff;
}

.markdown-content :deep(*) {
  box-sizing: border-box;
}

.markdown-content :deep(h1),
.markdown-content :deep(h2),
.markdown-content :deep(h3),
.markdown-content :deep(h4),
.markdown-content :deep(h5),
.markdown-content :deep(h6),
.markdown-content :deep(p),
.markdown-content :deep(ul),
.markdown-content :deep(ol),
.markdown-content :deep(blockquote),
.markdown-content :deep(hr),
.markdown-content :deep(.code-block),
.markdown-content :deep(.table-wrapper) {
  margin: 0 0 var(--markdown-block-gap);
}

.markdown-content :deep(p:last-child),
.markdown-content :deep(ul:last-child),
.markdown-content :deep(ol:last-child),
.markdown-content :deep(blockquote:last-child),
.markdown-content :deep(hr:last-child),
.markdown-content :deep(.code-block:last-child),
.markdown-content :deep(.table-wrapper:last-child),
.markdown-content :deep(h1:last-child),
.markdown-content :deep(h2:last-child),
.markdown-content :deep(h3:last-child),
.markdown-content :deep(h4:last-child),
.markdown-content :deep(h5:last-child),
.markdown-content :deep(h6:last-child) {
  margin-bottom: 0;
}

.markdown-content :deep(h1),
.markdown-content :deep(h2),
.markdown-content :deep(h3) {
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.2;
  color: var(--n-text-color);
}

.markdown-content :deep(h1) {
  font-size: 1.55rem;
  margin-top: 0.15rem;
}

.markdown-content :deep(h2) {
  font-size: 1.26rem;
  padding-top: 0.2rem;
}

.markdown-content :deep(h3) {
  font-size: 1.08rem;
  color: var(--n-text-color);
}

.markdown-content :deep(h4),
.markdown-content :deep(h5),
.markdown-content :deep(h6) {
  font-size: 0.95rem;
  font-weight: 700;
  line-height: 1.3;
  color: var(--markdown-muted);
}

.markdown-content :deep(p),
.markdown-content :deep(li) {
  color: var(--n-text-color);
}

.markdown-content :deep(strong) {
  font-weight: 700;
}

.markdown-content :deep(ul),
.markdown-content :deep(ol) {
  padding-left: 1.25rem;
}

.markdown-content :deep(li + li) {
  margin-top: 0.38rem;
}

.markdown-content :deep(ul ul),
.markdown-content :deep(ol ol),
.markdown-content :deep(ul ol),
.markdown-content :deep(ol ul) {
  margin-top: 0.5rem;
  margin-bottom: 0;
}

.markdown-content :deep(blockquote) {
  padding: 0.95rem 1rem 0.95rem 1.1rem;
  border-left: 3px solid color-mix(in srgb, var(--n-primary-color) 62%, white 38%);
  background: linear-gradient(180deg, var(--markdown-surface-strong), var(--markdown-surface));
  border-radius: 0 14px 14px 0;
  color: var(--markdown-muted);
}

.markdown-content :deep(blockquote p),
.markdown-content :deep(blockquote li) {
  color: inherit;
}

.markdown-content :deep(hr) {
  border: none;
  border-top: 1px solid var(--markdown-border);
}

.markdown-content :deep(:not(pre) > code) {
  font-family: 'Fira Code', monospace;
  font-size: 0.9em;
  background: var(--markdown-inline-code-bg);
  color: var(--n-text-color);
  border: 1px solid var(--markdown-border);
  border-radius: 8px;
  padding: 0.14em 0.46em;
}

.markdown-content :deep(a) {
  color: var(--markdown-link);
  text-decoration: none;
  text-underline-offset: 0.18em;
  font-weight: 600;
}

.markdown-content :deep(a:hover) {
  text-decoration: underline;
}

.markdown-content :deep(.code-block) {
  overflow: hidden;
  border-radius: 18px;
  border: 1px solid var(--markdown-code-border);
  background: var(--markdown-code-bg);
  box-shadow:
    var(--markdown-code-shadow),
    inset 0 1px 0 rgba(255, 255, 255, 0.04);
}

.markdown-content :deep(.code-block__header) {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 42px;
  padding: 0 16px;
  background:
    radial-gradient(circle at top left, rgba(148, 163, 184, 0.12), transparent 32%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.05), transparent),
    var(--markdown-code-header);
  border-bottom: 1px solid var(--markdown-code-header-border);
}

.markdown-content :deep(.code-block__chrome) {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: 0 0 auto;
}

.markdown-content :deep(.code-block__dot) {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  box-shadow:
    inset 0 1px 1px rgba(255, 255, 255, 0.35),
    0 0 0 1px rgba(15, 23, 42, 0.15);
}

.markdown-content :deep(.code-block__dot--red) {
  background: linear-gradient(180deg, #ff8b81 0%, #ff5f57 100%);
}

.markdown-content :deep(.code-block__dot--amber) {
  background: linear-gradient(180deg, #ffd58a 0%, #ffbd2e 100%);
}

.markdown-content :deep(.code-block__dot--green) {
  background: linear-gradient(180deg, #59d499 0%, #28c840 100%);
}

.markdown-content :deep(.code-block__label) {
  font-family: 'Fira Code', monospace;
  font-size: 0.74rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgba(226, 232, 240, 0.86);
  padding: 0.36rem 0.72rem;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.12);
  border: 1px solid rgba(148, 163, 184, 0.12);
  backdrop-filter: blur(8px);
  margin-right: auto;
}

.markdown-content :deep(.code-block__copy) {
  flex: 0 0 auto;
  min-width: 66px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid rgba(148, 163, 184, 0.16);
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.32);
  color: rgba(226, 232, 240, 0.88);
  font-size: 0.76rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  cursor: pointer;
  transition:
    transform 0.18s ease,
    background-color 0.2s ease,
    border-color 0.2s ease,
    color 0.2s ease;
}

.markdown-content :deep(.code-block__copy:hover) {
  transform: translateY(-1px);
  background: rgba(30, 41, 59, 0.56);
  border-color: rgba(148, 163, 184, 0.28);
}

.markdown-content :deep(.code-block__copy[data-copied='true']) {
  background: rgba(38, 208, 124, 0.16);
  border-color: rgba(74, 222, 128, 0.34);
  color: #d1fae5;
}

.markdown-content :deep(.code-block__body) {
  max-height: 420px;
  overflow: auto;
  color: var(--markdown-code-text);
  scrollbar-width: thin;
  scrollbar-color: var(--markdown-code-scrollbar) transparent;
}

.markdown-content :deep(.code-block__body::-webkit-scrollbar) {
  width: 10px;
  height: 10px;
}

.markdown-content :deep(.code-block__body::-webkit-scrollbar-track) {
  background: transparent;
}

.markdown-content :deep(.code-block__body::-webkit-scrollbar-thumb) {
  background: var(--markdown-code-scrollbar);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: padding-box;
}

.markdown-content :deep(.shiki),
.markdown-content :deep(pre) {
  margin: 0 !important;
  padding: 18px 20px !important;
  background: transparent !important;
  overflow: visible !important;
  font-size: 0.92rem;
  line-height: 1.7;
}

.markdown-content :deep(.shiki) {
  min-width: max-content;
}

.markdown-content :deep(pre code),
.markdown-content :deep(.shiki code) {
  background: transparent;
  padding: 0;
}

.markdown-content :deep(.table-wrapper) {
  overflow-x: auto;
  border: 1px solid var(--markdown-border-strong);
  border-radius: 16px;
  background: var(--markdown-surface);
}

.markdown-content :deep(table) {
  width: 100%;
  min-width: 360px;
  border-collapse: collapse;
  border-spacing: 0;
}

.markdown-content :deep(th),
.markdown-content :deep(td) {
  padding: 12px 14px;
  text-align: left;
  vertical-align: top;
  border-bottom: 1px solid var(--markdown-border);
}

.markdown-content :deep(th) {
  background: var(--markdown-surface-strong);
  font-size: 0.85rem;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.markdown-content :deep(tr:last-child td) {
  border-bottom: none;
}

.markdown-content :deep(img) {
  display: block;
  max-width: 100%;
  border-radius: 16px;
}

@media (max-width: 720px) {
  .message-bubble {
    gap: 10px;
  }

  .content {
    padding: 13px 16px;
    font-size: 14px;
  }

  .message-bubble.assistant .content {
    padding: 8px 0;
  }

  .attachment-strip {
    flex-direction: column;
  }

  .attachment-pill {
    max-width: 100%;
  }

  .attachment-pill__media {
    width: 50px;
    height: 50px;
    flex-basis: 50px;
  }

  .branch-panel {
    padding: 10px 12px;
  }

  .branch-rail {
    gap: 8px;
  }

  .branch-track {
    gap: 6px;
  }

  .branch-node {
    width: 22px;
  }

  .markdown-content {
    --markdown-block-gap: 14px;
  }

  .markdown-content :deep(.shiki),
  .markdown-content :deep(pre) {
    padding: 15px 16px !important;
    font-size: 0.88rem;
  }

  .markdown-content :deep(.code-block__header) {
    padding: 0 12px;
  }

  .markdown-content :deep(.code-block__label) {
    padding: 0.3rem 0.6rem;
    font-size: 0.7rem;
  }

  .markdown-content :deep(.code-block__copy) {
    min-width: 60px;
    height: 28px;
    padding: 0 10px;
    font-size: 0.72rem;
  }

  .markdown-content :deep(th),
  .markdown-content :deep(td) {
    padding: 11px 12px;
  }
}
</style>
