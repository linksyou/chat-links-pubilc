<script setup lang="ts">
import { nextTick, ref } from 'vue'
import type { ViewMessage } from './messageBubbleShared'
import MessageBubble from './MessageBubble.vue'

defineProps<{
  messages: ViewMessage[]
  isSending?: boolean
}>()

const emit = defineEmits<{
  (e: 'regenerate'): void
  (e: 'select-branch', messageId: string): void
}>()

const scrollArea = ref<HTMLElement | null>(null)

const scrollToBottom = async () => {
  await nextTick()

  if (scrollArea.value) {
    scrollArea.value.scrollTop = scrollArea.value.scrollHeight
  }
}

defineExpose({
  scrollToBottom
})
</script>

<template>
  <div ref="scrollArea" class="chat-scroll-area">
    <div class="chat-message-list">
      <MessageBubble
        v-for="(message, index) in messages"
        :key="message.id ?? index"
        :message="message"
        :can-regenerate="!isSending && index === messages.length - 1 && message.role === 'assistant'"
        :disable-branch-navigation="Boolean(isSending)"
        @regenerate="emit('regenerate')"
        @select-branch="emit('select-branch', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.chat-scroll-area {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
  padding: 24px 0;
  scrollbar-width: thin;
  scrollbar-color: rgba(100, 116, 139, 0.28) transparent;
}

.chat-scroll-area::-webkit-scrollbar {
  width: 8px;
}

.chat-scroll-area::-webkit-scrollbar-track {
  background: transparent;
}

.chat-scroll-area::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(100, 116, 139, 0.28);
  border: 2px solid transparent;
  background-clip: padding-box;
}

.chat-scroll-area:hover::-webkit-scrollbar-thumb {
  background: rgba(100, 116, 139, 0.4);
  border: 2px solid transparent;
  background-clip: padding-box;
}

html[data-theme='dark'] .chat-scroll-area {
  scrollbar-color: rgba(148, 163, 184, 0.22) transparent;
}

html[data-theme='dark'] .chat-scroll-area::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.22);
  border: 2px solid transparent;
  background-clip: padding-box;
}

html[data-theme='dark'] .chat-scroll-area:hover::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.32);
  border: 2px solid transparent;
  background-clip: padding-box;
}

.chat-message-list {
  max-width: 820px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: 0 24px;
}

@media (max-width: 720px) {
  .chat-scroll-area {
    padding: 24px 0;
  }

  .chat-message-list {
    gap: 24px;
    padding: 0 24px;
  }
}
</style>
