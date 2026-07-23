<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import ChatHeader from '../components/chat/ChatHeader.vue'
import ChatSidebar from '../components/chat/ChatSidebar.vue'
import EmptyState from '../components/chat/EmptyState.vue'
import MessageList from '../components/chat/MessageList.vue'
import PerformanceMetricsModal from '../components/chat/PerformanceMetricsModal.vue'
import PromptInput from '../components/chat/PromptInput.vue'
import WorkspaceChangeApprovalBar from '../components/chat/WorkspaceChangeApprovalBar.vue'
import WorkspaceChangesPanel from '../components/chat/WorkspaceChangesPanel.vue'
import type { ViewMessage } from '../components/chat/messageBubbleShared'
import { useChatRuntime } from '../composables/useChatRuntime'
import { useAuthStore } from '../store/auth'
import { useSessionStore } from '../store/sessions'

const isSidebarCollapsed = ref(false)
const isPerformanceMetricsOpen = ref(false)
const isChangesOpen = ref(false)
const messageListRef = ref<InstanceType<typeof MessageList> | null>(null)
const sessionStore = useSessionStore()
const authStore = useAuthStore()
const router = useRouter()

const messages = computed<ViewMessage[]>(() => {
  const sessionId = sessionStore.activeSessionId
  if (!sessionId) {
    return []
  }

  return sessionStore.activeMessages.map((message) => ({
    id: message.id,
    role: message.role,
    content: message.content,
    attachments: message.attachments,
    reasoningContent: message.reasoningContent,
    status: message.status,
    agentSteps: message.agentSteps,
    citations: message.citations,
    updatedAt: message.updatedAt,
    branchState: sessionStore.getAssistantBranchState(sessionId, message.id)
  }))
})
const historyItems = computed(() => sessionStore.sessions)
const isChatStarted = computed(() => sessionStore.hasStartedChat)

const scrollToBottom = async () => {
  await messageListRef.value?.scrollToBottom()
}

const chatRuntime = useChatRuntime({
  scrollToBottom,
  sessionStore
})
const {
  prompt,
  attachments,
  attachmentError,
  canSend,
  isGenerationActive,
  isSending,
  responseMode,
  webSearchMode,
  knowledgeMode,
  appliedChanges,
  approvalMode,
  workspaceConnected,
  workspaceName,
  workspaceStatus,
  workspaceSupported,
  workspaceError,
  pendingChange
} = chatRuntime

watch(() => appliedChanges.value.length, (count, previousCount) => {
  if (count > previousCount) isChangesOpen.value = true
})

watch(() => workspaceConnected.value, (connected) => {
  if (!connected) isChangesOpen.value = false
})

const approveChangeAndAllow = () => {
  chatRuntime.setWorkspaceApprovalMode('full-access')
}

const openPerformanceMetrics = () => {
  isPerformanceMetricsOpen.value = true
}

const closePerformanceMetrics = () => {
  isPerformanceMetricsOpen.value = false
}

const openDeveloperMetrics = () => {
  void router.push('/developer')
}

const openKnowledge = () => {
  void router.push('/knowledge')
}

const logout = async () => {
  await authStore.logout()
  await router.push('/login')
}

onMounted(async () => {
  await Promise.all([sessionStore.loadSessions(), chatRuntime.initializeWorkspace()])
  await scrollToBottom()
})
</script>

<template>
  <div class="chat-layout">
    <ChatSidebar
      :collapsed="isSidebarCollapsed"
      :history-items="historyItems"
      :active-session-id="sessionStore.activeSessionId"
      :generating-session-ids="chatRuntime.generatingSessionIds.value"
      :current-user="authStore.user"
      @create="chatRuntime.createSession"
      @select="chatRuntime.selectSession"
      @delete="chatRuntime.deleteSession"
      @rename="sessionStore.renameSession"
      @collapse="isSidebarCollapsed = true"
      @open-metrics="openPerformanceMetrics"
      @open-developer="openDeveloperMetrics"
      @open-knowledge="openKnowledge"
      @logout="logout"
    />

    <main class="main-content">
      <PerformanceMetricsModal v-if="isPerformanceMetricsOpen" @close="closePerformanceMetrics" />
      <div class="header-shell" :class="{ collapsed: isSidebarCollapsed }">
        <button
          v-if="isSidebarCollapsed"
          class="floating-open-btn visible"
          title="Open sidebar"
          @click="isSidebarCollapsed = false"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <path
              d="M4 6h16M4 12h16M4 18h16"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>

        <ChatHeader
          :chat-started="isChatStarted"
          :compact-left="isSidebarCollapsed"
          :workspace-connected="workspaceConnected"
          :workspace-name="workspaceName"
          :approval-mode="approvalMode"
          :change-count="appliedChanges.length"
          :changes-open="isChangesOpen"
          @update:approval-mode="chatRuntime.setWorkspaceApprovalMode"
          @toggle-changes="isChangesOpen = !isChangesOpen"
        />
      </div>

      <EmptyState
        v-if="!isChatStarted"
        :prompt="prompt"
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
        @update:prompt="prompt = $event"
        @update:response-mode="chatRuntime.setResponseMode"
        @update:web-search-mode="chatRuntime.setWebSearchMode"
        @update:knowledge-mode="chatRuntime.setKnowledgeMode"
        @select-workspace="chatRuntime.selectWorkspace"
        @request-workspace-permission="chatRuntime.requestWorkspacePermission"
        @disconnect-workspace="chatRuntime.disconnectWorkspace"
        @add-files="chatRuntime.addFiles"
        @remove-attachment="chatRuntime.removeAttachment"
        @submit="chatRuntime.send"
      />

      <div v-else class="chat-container">
        <MessageList
          ref="messageListRef"
          :messages="messages"
          :is-sending="isGenerationActive"
          @regenerate="chatRuntime.regenerate"
          @select-branch="chatRuntime.selectBranch"
        />

        <WorkspaceChangeApprovalBar
          :change="pendingChange"
          @approve="chatRuntime.approveChange"
          @approve-all="approveChangeAndAllow"
          @reject="chatRuntime.rejectChange"
          @view-changes="isChangesOpen = true"
        />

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
          @update:model-value="prompt = $event"
          @update:response-mode="chatRuntime.setResponseMode"
          @update:web-search-mode="chatRuntime.setWebSearchMode"
          @update:knowledge-mode="chatRuntime.setKnowledgeMode"
          @select-workspace="chatRuntime.selectWorkspace"
          @request-workspace-permission="chatRuntime.requestWorkspacePermission"
          @disconnect-workspace="chatRuntime.disconnectWorkspace"
          @add-files="chatRuntime.addFiles"
          @remove-attachment="chatRuntime.removeAttachment"
          @submit="chatRuntime.send"
          @stop="chatRuntime.stop"
        />
      </div>
    </main>

    <WorkspaceChangesPanel
      :open="isChangesOpen"
      :changes="appliedChanges"
      :pending-change="pendingChange"
      @close="isChangesOpen = false"
      @clear="chatRuntime.clearAppliedChanges"
    />
  </div>
</template>

<style scoped>
.chat-layout {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background-color: var(--n-color);
  color: var(--n-text-color);
  overflow: hidden;
}

.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  position: relative;
  background-color: var(--n-color);
  overflow: hidden;
}

.header-shell {
  display: flex;
  align-items: stretch;
  transition: padding-left 0.3s ease;
}

.header-shell.collapsed {
  padding-left: 12px;
}

.floating-open-btn {
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: transparent;
  border: 1px solid transparent;
  color: var(--n-text-color-3);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  align-self: center;
  margin-right: 8px;
  transition: all 0.3s;
}

.floating-open-btn.visible {
  opacity: 1;
}

.floating-open-btn:hover {
  background: var(--n-color-hover);
  color: var(--n-text-color);
}

.chat-container {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  animation: fadeIn 0.3s ease-out;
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
</style>
