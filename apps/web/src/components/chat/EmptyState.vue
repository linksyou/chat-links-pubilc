<script setup lang="ts">
import type { ResponseMode, WebSearchMode } from '../../api/chat'
import type { AttachmentRecord } from '../../utils/attachments'
import PromptInput from './PromptInput.vue'

defineProps<{
  prompt: string
  attachments: AttachmentRecord[]
  attachmentError: string
  canSend: boolean
  isSending: boolean
  responseMode: ResponseMode
  webSearchMode: WebSearchMode
  knowledgeMode: boolean
  workspaceName: string
  workspaceStatus: 'unsupported' | 'disconnected' | 'permission-required' | 'ready' | 'error'
  workspaceSupported: boolean
  workspaceError: string
}>()

const emit = defineEmits<{
  (e: 'update:prompt', value: string): void
  (e: 'update:responseMode', value: ResponseMode): void
  (e: 'update:webSearchMode', value: WebSearchMode): void
  (e: 'update:knowledgeMode', value: boolean): void
  (e: 'select-workspace'): void
  (e: 'request-workspace-permission'): void
  (e: 'disconnect-workspace'): void
  (e: 'add-files', files: FileList | File[]): void
  (e: 'remove-attachment', attachmentId: string): void
  (e: 'submit'): void
}>()
</script>

<template>
  <div class="welcome-container">
    <h1 class="glow-title">chat-links</h1>

    <PromptInput
      :model-value="prompt"
      :attachments="attachments"
      :attachment-error="attachmentError"
      :can-send="canSend"
      :is-sending="isSending"
      :response-mode="responseMode"
      :web-search-mode="webSearchMode"
      :knowledge-mode="knowledgeMode"
      :workspace-name="workspaceName"
      :workspace-status="workspaceStatus"
      :workspace-supported="workspaceSupported"
      :workspace-error="workspaceError"
      placeholder="Ask anything here"
      centered
      @update:model-value="emit('update:prompt', $event)"
      @update:response-mode="emit('update:responseMode', $event)"
      @update:web-search-mode="emit('update:webSearchMode', $event)"
      @update:knowledge-mode="emit('update:knowledgeMode', $event)"
      @select-workspace="emit('select-workspace')"
      @request-workspace-permission="emit('request-workspace-permission')"
      @disconnect-workspace="emit('disconnect-workspace')"
      @add-files="emit('add-files', $event)"
      @remove-attachment="emit('remove-attachment', $event)"
      @submit="emit('submit')"
    />
  </div>
</template>

<style scoped>
.welcome-container {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 0 24px 12vh;
  animation: fadeIn 0.4s ease-out;
}

@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.glow-title {
  font-size: 2.2rem;
  font-weight: 600;
  text-align: center;
  margin-bottom: 32px;
  color: var(--n-text-color);
  letter-spacing: -0.02em;
}
</style>
