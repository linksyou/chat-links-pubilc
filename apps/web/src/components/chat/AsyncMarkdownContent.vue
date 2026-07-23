<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { ViewMessage } from './messageBubbleShared'

const STREAM_RENDER_THROTTLE_MS = 120

type RenderMarkdownToHtml = (source: string, options?: { cacheKey?: string }) => Promise<string>
type MarkdownRendererModule = {
  renderMarkdownToHtml: RenderMarkdownToHtml
}

const props = defineProps<{
  message: ViewMessage
}>()

const emit = defineEmits<{
  (e: 'content-resized'): void
}>()

const renderedHtml = ref('')
let renderTaskId = 0
let renderThrottleTimer: ReturnType<typeof globalThis.setTimeout> | null = null
let markdownRendererPromise: Promise<RenderMarkdownToHtml> | null = null
const markdownRendererLoaders = import.meta.glob<MarkdownRendererModule>('../../utils/markdown.ts')

const getMarkdownRenderer = () => {
  if (!markdownRendererPromise) {
    const loadMarkdownRendererModule = markdownRendererLoaders['../../utils/markdown.ts']
    markdownRendererPromise = loadMarkdownRendererModule().then((module) => module.renderMarkdownToHtml)
  }

  return markdownRendererPromise
}

const getFallbackHtml = () => {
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
}

const clearRenderThrottle = () => {
  if (renderThrottleTimer !== null) {
    globalThis.clearTimeout(renderThrottleTimer)
    renderThrottleTimer = null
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

watch(
  () => [props.message.id, props.message.content, props.message.status, props.message.updatedAt] as const,
  async () => {
    const taskId = ++renderTaskId

    if (!props.message.content) {
      clearRenderThrottle()
      renderedHtml.value = getFallbackHtml()
      await nextTick()
      emit('content-resized')
      return
    }

    const renderCurrentMessage = async () => {
      const renderMarkdownToHtml = await getMarkdownRenderer()
      const html = await renderMarkdownToHtml(props.message.content, {
        cacheKey: `${props.message.id}:${props.message.updatedAt}`
      })

      if (taskId === renderTaskId) {
        renderedHtml.value = html
        await nextTick()
        emit('content-resized')
      }
    }

    if (props.message.status === 'streaming') {
      clearRenderThrottle()
      renderThrottleTimer = globalThis.setTimeout(() => {
        renderThrottleTimer = null
        void renderCurrentMessage()
      }, STREAM_RENDER_THROTTLE_MS)
      return
    }

    clearRenderThrottle()
    await renderCurrentMessage()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearRenderThrottle()
})
</script>

<template>
  <div class="content markdown-content" v-html="renderedHtml" @click="handleMarkdownClick" />
</template>

<style scoped>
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

.markdown-content :deep(li > p) {
  margin-bottom: 0;
}

.markdown-content :deep(li > p + p) {
  margin-top: 0.5rem;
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
