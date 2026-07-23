<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Book, Folder, FolderOff, World } from '@vicons/tabler'
import { NIcon, NInput } from 'naive-ui'
import type { ResponseMode, WebSearchMode } from '../../api/chat'
import {
  ATTACHMENT_ACCEPT_ATTRIBUTE,
  formatAttachmentSize,
  formatAttachmentType,
  type AttachmentRecord
} from '../../utils/attachments'

interface ResponseModeOption {
  id: ResponseMode
  label: string
  description: string
}

interface WebSearchOption {
  id: WebSearchMode
  label: string
  description: string
}

const MODE_OPTIONS: ResponseModeOption[] = [
  {
    id: 'quick',
    label: 'Model 快速',
    description: '日常闲聊，响应更高效'
  },
  {
    id: 'thinking',
    label: 'Model 思考',
    description: '深度思考，回答更充分'
  }
]

const WEB_SEARCH_OPTIONS: WebSearchOption[] = [
  {
    id: 'auto',
    label: '自动',
    description: '自动判断联网获取信息'
  },
  {
    id: 'off',
    label: '关闭',
    description: '不再联网获取信息'
  }
]

const props = withDefaults(
  defineProps<{
    modelValue: string
    attachments: AttachmentRecord[]
    attachmentError: string
    canSend: boolean
    isSending: boolean
    placeholder: string
    responseMode: ResponseMode
    webSearchMode: WebSearchMode
    knowledgeMode: boolean
    workspaceName: string
    workspaceStatus: 'unsupported' | 'disconnected' | 'permission-required' | 'ready' | 'error'
    workspaceSupported: boolean
    workspaceError: string
    centered?: boolean
  }>(),
  {
    centered: false
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'update:responseMode', value: ResponseMode): void
  (e: 'update:webSearchMode', value: WebSearchMode): void
  (e: 'update:knowledgeMode', value: boolean): void
  (e: 'select-workspace'): void
  (e: 'request-workspace-permission'): void
  (e: 'disconnect-workspace'): void
  (e: 'add-files', files: FileList | File[]): void
  (e: 'remove-attachment', attachmentId: string): void
  (e: 'submit'): void
  (e: 'stop'): void
}>()

const modeMenuRef = ref<HTMLElement | null>(null)
const toolsMenuRef = ref<HTMLElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const isModeMenuOpen = ref(false)
const isToolsMenuOpen = ref(false)
const isWebSearchSubmenuOpen = ref(false)
const isDragActive = ref(false)
const dragDepth = ref(0)

const inputValue = computed({
  get: () => props.modelValue,
  set: (value: string) => emit('update:modelValue', value)
})

const selectedMode = computed(() => MODE_OPTIONS.find((option) => option.id === props.responseMode) ?? MODE_OPTIONS[0])
const selectedWebSearchOption = computed(
  () => WEB_SEARCH_OPTIONS.find((option) => option.id === props.webSearchMode) ?? WEB_SEARCH_OPTIONS[0]
)
const workspaceReady = computed(() => props.workspaceStatus === 'ready' && Boolean(props.workspaceName))
const workspaceDescription = computed(() => {
  if (!props.workspaceSupported || props.workspaceStatus === 'unsupported') return '当前浏览器不支持目录写入'
  if (props.workspaceStatus === 'permission-required') return '点击重新授权项目目录'
  if (workspaceReady.value) return props.workspaceName
  return '选择项目目录并允许自动修改'
})

const handleEnter = (event: KeyboardEvent) => {
  if (event.shiftKey) {
    return
  }

  event.preventDefault()
  emit('submit')
}

const toggleModeMenu = () => {
  isModeMenuOpen.value = !isModeMenuOpen.value
}

const selectMode = (mode: ResponseMode) => {
  emit('update:responseMode', mode)
  isModeMenuOpen.value = false
}

const toggleToolsMenu = () => {
  isToolsMenuOpen.value = !isToolsMenuOpen.value
  if (!isToolsMenuOpen.value) {
    isWebSearchSubmenuOpen.value = false
  }
}

const openWebSearchSubmenu = () => {
  isWebSearchSubmenuOpen.value = true
}

const toggleWebSearchSubmenu = () => {
  isWebSearchSubmenuOpen.value = !isWebSearchSubmenuOpen.value
}

const selectWebSearchMode = (mode: WebSearchMode) => {
  emit('update:webSearchMode', mode)
  isWebSearchSubmenuOpen.value = false
  isToolsMenuOpen.value = false
}

const toggleKnowledgeMode = () => {
  emit('update:knowledgeMode', !props.knowledgeMode)
}

const openWorkspace = () => {
  isToolsMenuOpen.value = false
  if (props.workspaceStatus === 'permission-required') {
    emit('request-workspace-permission')
    return
  }
  emit('select-workspace')
}

const openFilePicker = () => {
  isToolsMenuOpen.value = false
  isWebSearchSubmenuOpen.value = false
  fileInputRef.value?.click()
}

const handleFileInputChange = (event: Event) => {
  const target = event.target
  if (!(target instanceof HTMLInputElement) || !target.files?.length) {
    return
  }

  emit('add-files', target.files)
  target.value = ''
}

const handleDragEnter = (event: DragEvent) => {
  event.preventDefault()
  dragDepth.value += 1
  isDragActive.value = true
}

const handleDragOver = (event: DragEvent) => {
  event.preventDefault()
  isDragActive.value = true
}

const handleDragLeave = (event: DragEvent) => {
  event.preventDefault()
  dragDepth.value = Math.max(0, dragDepth.value - 1)
  if (dragDepth.value === 0) {
    isDragActive.value = false
  }
}

const handleDrop = (event: DragEvent) => {
  event.preventDefault()
  dragDepth.value = 0
  isDragActive.value = false

  if (event.dataTransfer?.files?.length) {
    emit('add-files', event.dataTransfer.files)
  }
}

const attachmentStatusLabel = (attachment: AttachmentRecord) => {
  if (attachment.status === 'uploading') {
    return typeof attachment.uploadProgress === 'number'
      ? `Uploading ${Math.round(attachment.uploadProgress)}%`
      : 'Uploading'
  }

  if (attachment.status === 'error') {
    return attachment.errorMessage || 'Upload failed'
  }

  return `${formatAttachmentType(attachment.mimeType)} ${formatAttachmentSize(attachment.size)}`
}

const handleDocumentPointerDown = (event: MouseEvent) => {
  const target = event.target
  if (!(target instanceof Node)) {
    return
  }

  if (!modeMenuRef.value?.contains(target)) {
    isModeMenuOpen.value = false
  }

  if (!toolsMenuRef.value?.contains(target)) {
    isToolsMenuOpen.value = false
    isWebSearchSubmenuOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentPointerDown)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleDocumentPointerDown)
})
</script>

<template>
  <div class="input-container" :class="{ 'center-prompt': centered, 'bottom-prompt': !centered }">
    <div
      class="input-box"
      :class="{ 'drag-active': isDragActive }"
      @dragenter="handleDragEnter"
      @dragover="handleDragOver"
      @dragleave="handleDragLeave"
      @drop="handleDrop"
    >
      <input
        ref="fileInputRef"
        class="attachment-picker-input"
        type="file"
        :accept="ATTACHMENT_ACCEPT_ATTRIBUTE"
        multiple
        @change="handleFileInputChange"
      >

      <div v-if="attachments.length > 0" class="attachment-strip">
        <article
          v-for="attachment in attachments"
          :key="attachment.id"
          class="attachment-pill"
          :class="{
            'attachment-card--pdf': attachment.kind === 'pdf',
            'attachment-pill--uploading': attachment.status === 'uploading',
            'attachment-pill--error': attachment.status === 'error'
          }"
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
                  <path
                    d="M8.9 16.6C10.6 16.1 12.4 15.9 14.3 16"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  />
                </svg>
              </div>
            </div>

          </div>

          <div class="attachment-pill__body">
            <span class="attachment-pill__name">{{ attachment.name }}</span>
            <span class="attachment-pill__meta">{{ attachmentStatusLabel(attachment) }}</span>
          </div>

          <button
            type="button"
            class="attachment-pill__remove"
            :disabled="isSending"
            aria-label="Remove attachment"
            @click="emit('remove-attachment', attachment.id)"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M4 4L12 12M12 4L4 12"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </article>
      </div>

      <div v-if="attachmentError" class="attachment-error">{{ attachmentError }}</div>
      <div v-else-if="isDragActive" class="attachment-hint">Drop images or PDFs to attach them</div>

      <div v-if="workspaceReady || knowledgeMode || webSearchMode === 'auto' || workspaceError" class="capability-strip">
        <span
          v-if="workspaceReady"
          class="capability-chip"
          :title="`已连接项目：${workspaceName}`"
        >
          <n-icon :component="Folder" size="15" aria-hidden="true" />
          <span class="capability-chip__text">{{ workspaceName }}</span>
          <button
            type="button"
            class="capability-chip__remove"
            aria-label="断开项目文件夹"
            :disabled="isSending"
            @click="emit('disconnect-workspace')"
          >×</button>
        </span>
        <span v-if="knowledgeMode" class="capability-chip">
          <n-icon :component="Book" size="15" aria-hidden="true" />
          我的资料
        </span>
        <span v-if="webSearchMode === 'auto'" class="capability-chip">
          <n-icon :component="World" size="15" aria-hidden="true" />
          网页调研
        </span>
        <span v-if="workspaceError" class="capability-error" :title="workspaceError">{{ workspaceError }}</span>
      </div>

      <n-input
        v-model:value="inputValue"
        type="textarea"
        :placeholder="placeholder"
        :autosize="centered ? { minRows: 2, maxRows: 8 } : { minRows: 1, maxRows: 8 }"
        :bordered="false"
        class="minimal-input"
        @keydown.enter="handleEnter"
      />

      <div class="action-bar">
        <div class="left-actions">
          <div ref="toolsMenuRef" class="tools-selector">
            <transition name="mode-menu">
              <div v-if="isToolsMenuOpen" class="tools-menu">
                <button type="button" class="tools-option" :disabled="isSending" @click="openFilePicker">
                  <span class="tools-option__icon" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M16.5 6.5L9 14a3 3 0 1 0 4.24 4.24l7.01-7.01a5 5 0 0 0-7.07-7.07L5.46 11.9"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </span>
                  <span class="tools-copy">
                    <span class="tools-label">文件和图片</span>
                    <span class="tools-description">点击上传文件</span>
                  </span>
                </button>

                <button
                  type="button"
                  class="tools-option"
                  :class="{ active: workspaceReady }"
                  :disabled="isSending || !workspaceSupported"
                  @click="openWorkspace"
                >
                  <span class="tools-option__icon" aria-hidden="true">
                    <n-icon :component="workspaceSupported ? Folder : FolderOff" size="19" />
                  </span>
                  <span class="tools-copy">
                    <span class="tools-label">项目文件夹</span>
                    <span class="tools-description">{{ workspaceDescription }}</span>
                  </span>
                  <span v-if="workspaceReady" class="mode-check" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                      <path d="M4.5 10.5L8.25 14.25L15.5 6.75" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </span>
                </button>

                <button
                  type="button"
                  class="tools-option"
                  :class="{ active: knowledgeMode }"
                  :disabled="isSending"
                  @click="toggleKnowledgeMode"
                >
                  <span class="tools-option__icon" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M5 5.75C5 4.78 5.78 4 6.75 4H18.5V19.5H6.75C5.78 19.5 5 18.72 5 17.75V5.75Z"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linejoin="round"
                      />
                      <path
                        d="M8 8H15.5M8 11.5H15.5M8 15H12.5"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                      />
                    </svg>
                  </span>
                  <span class="tools-copy">
                    <span class="tools-label">我的资料</span>
                    <span class="tools-description">{{ knowledgeMode ? '已启用，按需检索' : '允许使用我的资料' }}</span>
                  </span>
                  <span v-if="knowledgeMode" class="mode-check" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                      <path
                        d="M4.5 10.5L8.25 14.25L15.5 6.75"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </span>
                </button>

                <div class="tools-option-shell" @mouseenter="openWebSearchSubmenu">
                  <button
                    type="button"
                    class="tools-option tools-option--submenu"
                    :class="{ active: isWebSearchSubmenuOpen }"
                    @click="toggleWebSearchSubmenu"
                  >
                    <span class="tools-option__icon" aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                        <path
                          d="M12 21C16.9706 21 21 16.9706 21 12C21 7.02944 16.9706 3 12 3C7.02944 3 3 7.02944 3 12C3 16.9706 7.02944 21 12 21Z"
                          stroke="currentColor"
                          stroke-width="1.8"
                        />
                        <path
                          d="M3.6 9H20.4M3.6 15H20.4M12 3C14.1 5.3 15.3 8.3 15.3 12C15.3 15.7 14.1 18.7 12 21C9.9 18.7 8.7 15.7 8.7 12C8.7 8.3 9.9 5.3 12 3Z"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </span>
                    <span class="tools-copy">
                      <span class="tools-label">网页调研</span>
                      <span class="tools-description">{{ selectedWebSearchOption.label }}</span>
                    </span>
                    <span class="tools-option__arrow" aria-hidden="true">
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                        <path
                          d="M6 3.5L10.5 8L6 12.5"
                          stroke="currentColor"
                          stroke-width="1.8"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </span>
                  </button>

                  <transition name="mode-menu">
                    <div v-if="isWebSearchSubmenuOpen" class="tools-submenu">
                      <button
                        v-for="option in WEB_SEARCH_OPTIONS"
                        :key="option.id"
                        type="button"
                        class="mode-option"
                        :class="{ active: option.id === webSearchMode }"
                        @click="selectWebSearchMode(option.id)"
                      >
                        <div class="mode-copy">
                          <span class="mode-label">{{ option.label }}</span>
                          <p class="mode-description">{{ option.description }}</p>
                        </div>

                        <span v-if="option.id === webSearchMode" class="mode-check" aria-hidden="true">
                          <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                            <path
                              d="M4.5 10.5L8.25 14.25L15.5 6.75"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            />
                          </svg>
                        </span>
                      </button>
                    </div>
                  </transition>
                </div>
              </div>
            </transition>

            <button
              type="button"
              class="attach-btn"
              title="打开工具配置"
              :class="{ active: isToolsMenuOpen, enabled: webSearchMode === 'auto' || knowledgeMode || workspaceReady }"
              :disabled="isSending"
              @click="toggleToolsMenu"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M12 5V19M5 12H19"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>

        <div class="right-actions">
          <div ref="modeMenuRef" class="mode-selector">
            <transition name="mode-menu">
              <div v-if="isModeMenuOpen" class="mode-menu">
                <button
                  v-for="option in MODE_OPTIONS"
                  :key="option.id"
                  type="button"
                  class="mode-option"
                  :class="{ active: option.id === responseMode }"
                  @click="selectMode(option.id)"
                >
                  <div class="mode-copy">
                    <span class="mode-label">{{ option.label }}</span>
                    <p class="mode-description">{{ option.description }}</p>
                  </div>

                  <span v-if="option.id === responseMode" class="mode-check" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                      <path
                        d="M4.5 10.5L8.25 14.25L15.5 6.75"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </span>
                </button>
              </div>
            </transition>

            <button
              type="button"
              class="mode-trigger"
              :class="{ open: isModeMenuOpen }"
              :aria-expanded="isModeMenuOpen"
              :title="selectedMode.description"
              @click="toggleModeMenu"
            >
              <span class="mode-trigger__label">{{ selectedMode.label }}</span>
              <span class="mode-trigger__icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M4 6L8 10L12 6"
                    stroke="currentColor"
                    stroke-width="2.1"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
            </button>
          </div>

          <button v-if="isSending && !centered" type="button" class="stop-btn" aria-label="Stop" @click="emit('stop')">
            <span class="stop-icon" />
          </button>
          <button
            v-else
            type="button"
            class="send-btn"
            :class="{ active: canSend }"
            :disabled="!canSend"
            @click="emit('submit')"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 19V5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
              <path
                d="M6.75 10.25L12 5L17.25 10.25"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.input-container {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
}

.bottom-prompt {
  padding: 0 24px 24px;
}

.input-box {
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.98), rgba(250, 250, 252, 0.98)),
    radial-gradient(circle at top left, rgba(59, 130, 246, 0.06), transparent 36%);
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 24px;
  padding: 12px 14px 14px 18px;
  box-shadow:
    0 16px 36px rgba(15, 23, 42, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.9);
  transition: border-color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease;
  display: flex;
  flex-direction: column;
}

.input-box.drag-active {
  border-color: rgba(29, 114, 255, 0.5);
  box-shadow:
    0 18px 42px rgba(37, 99, 235, 0.14),
    0 0 0 4px rgba(59, 130, 246, 0.08);
}

html[data-theme='dark'] .input-box {
  background:
    linear-gradient(180deg, rgba(34, 36, 42, 0.98), rgba(28, 30, 36, 0.98)),
    radial-gradient(circle at top left, rgba(96, 165, 250, 0.1), transparent 38%);
  border-color: rgba(255, 255, 255, 0.08);
  box-shadow:
    0 18px 40px rgba(2, 6, 23, 0.34),
    inset 0 1px 0 rgba(255, 255, 255, 0.04);
}

.input-box:focus-within {
  border-color: rgba(37, 99, 235, 0.24);
  box-shadow:
    0 18px 42px rgba(37, 99, 235, 0.12),
    inset 0 1px 0 rgba(255, 255, 255, 0.9);
}

.attachment-picker-input {
  display: none;
}

.attachment-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.attachment-pill {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 10px;
  max-width: min(100%, 304px);
  padding: 6px 30px 6px 6px;
  overflow: hidden;
  border-radius: 14px;
  background: linear-gradient(180deg, rgba(247, 247, 248, 0.96), rgba(240, 240, 242, 0.96));
  border: 1px solid rgba(15, 23, 42, 0.06);
}

.attachment-pill__media {
  display: flex;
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
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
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

.attachment-pill__remove {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 2;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.92);
  color: rgba(31, 41, 55, 0.82);
  border: 1px solid rgba(15, 23, 42, 0.08);
  box-shadow: 0 6px 14px rgba(15, 23, 42, 0.14);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    color 0.18s ease,
    transform 0.18s ease,
    box-shadow 0.18s ease;
}

.attachment-pill__remove:hover:not(:disabled) {
  transform: translateY(-1px);
  background: #ffffff;
  color: #111827;
  box-shadow: 0 8px 18px rgba(15, 23, 42, 0.18);
}

.attachment-pill__remove:disabled {
  opacity: 0.45;
  cursor: default;
}

.attachment-pill__body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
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

.attachment-error,
.attachment-hint {
  margin-bottom: 8px;
  font-size: 12px;
  line-height: 1.4;
}

.attachment-error {
  color: #d03050;
}

.attachment-hint {
  color: var(--n-text-color-2);
}

:deep(.minimal-input .n-input__textarea) {
  padding: 8px 0;
  font-size: 15px;
  line-height: 1.65;
}

:deep(.minimal-input .n-input__border),
:deep(.minimal-input .n-input__state-border) {
  display: none !important;
}

.action-bar {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 12px;
  margin-top: 10px;
  position: relative;
}

.left-actions,
.right-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.tools-selector,
.mode-selector {
  position: relative;
}

.attach-btn,
.send-btn,
.stop-btn {
  position: relative;
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    transform 0.18s ease,
    background-color 0.18s ease,
    color 0.18s ease,
    box-shadow 0.18s ease,
    border-color 0.18s ease;
}

.attach-btn {
  background: rgba(255, 255, 255, 0.94);
  color: #1f2937;
  border: 1px solid rgba(15, 23, 42, 0.08);
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.06);
  cursor: pointer;
}

.attach-btn:hover:not(:disabled),
.attach-btn.active {
  transform: translateY(-1px);
  border-color: rgba(15, 23, 42, 0.14);
  box-shadow: 0 10px 22px rgba(15, 23, 42, 0.08);
}

.attach-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.attach-btn.enabled::after {
  content: '';
  position: absolute;
  top: 6px;
  right: 6px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #1d72ff;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.92);
}

html[data-theme='dark'] .attach-btn {
  background: rgba(255, 255, 255, 0.06);
  color: #f8fafc;
  border-color: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .attach-btn.enabled::after {
  box-shadow: 0 0 0 2px rgba(28, 30, 36, 0.98);
}

.mode-trigger {
  min-width: 0;
  height: 34px;
  padding: 0 6px 0 12px;
  border: 1px solid rgba(15, 23, 42, 0.1);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.92);
  color: #1f2937;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  box-shadow:
    0 6px 18px rgba(15, 23, 42, 0.06),
    inset 0 1px 0 rgba(255, 255, 255, 0.9);
}

.mode-trigger__label {
  font-size: 13px;
  font-weight: 500;
  letter-spacing: -0.01em;
  white-space: nowrap;
}

.mode-trigger__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #6b7280;
  line-height: 1;
  transition: transform 0.18s ease;
}

.mode-trigger.open .mode-trigger__icon {
  transform: rotate(180deg);
}

.mode-menu,
.tools-menu,
.tools-submenu {
  position: absolute;
  padding: 6px;
  border-radius: 14px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  background: rgba(255, 255, 255, 0.96);
  box-shadow:
    0 18px 36px rgba(15, 23, 42, 0.14),
    0 6px 14px rgba(15, 23, 42, 0.06);
  backdrop-filter: blur(18px);
  z-index: 40;
}

.mode-menu {
  right: 0;
  bottom: calc(100% + 8px);
  width: min(248px, calc(100vw - 56px));
}

.tools-menu {
  left: 0;
  bottom: calc(100% + 12px);
  width: min(224px, calc(100vw - 48px));
}

.tools-submenu {
  left: calc(100% + 8px);
  top: 0;
  width: min(206px, calc(100vw - 48px));
}

.mode-option,
.tools-option {
  width: 100%;
  border: none;
  border-radius: 10px;
  background: transparent;
  padding: 7px 9px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.18s ease;
}

.mode-option {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.tools-option {
  min-height: 46px;
  display: flex;
  align-items: center;
  gap: 10px;
  color: #20242c;
}

.mode-option + .mode-option {
  margin-top: 2px;
}

.tools-option-shell + .tools-option-shell,
.tools-option + .tools-option {
  margin-top: 3px;
}

.mode-option:hover,
.tools-option:hover:not(:disabled),
.mode-option.active,
.tools-option.active {
  background: rgba(15, 23, 42, 0.035);
}

.tools-option:disabled {
  opacity: 0.5;
  cursor: default;
}

.mode-copy,
.tools-copy {
  min-width: 0;
}

.tools-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
}

.mode-label,
.tools-label {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.25;
  color: #20242c;
}

.tools-label {
  font-size: 13px;
}

.mode-description,
.tools-description {
  margin: 2px 0 0;
  font-size: 10px;
  line-height: 1.3;
  color: #7a808a;
}

.tools-description {
  margin-top: 0;
  font-size: 10px;
}

.mode-check {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  color: #1d72ff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 0;
}

.tools-option__icon,
.tools-option__arrow {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.tools-option__icon {
  color: #1f2937;
}

.tools-option__arrow {
  color: #6b7280;
}

.tools-option-shell {
  position: relative;
}

.tools-option--submenu {
  position: relative;
}

.mode-menu-enter-active,
.mode-menu-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
  transform-origin: bottom right;
}

.mode-menu-enter-from,
.mode-menu-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}

.send-btn {
  background: #d8dbe2;
  color: #ffffff;
  cursor: not-allowed;
  box-shadow: none;
}

.send-btn.active {
  background: linear-gradient(180deg, #1e293b, #111827);
  color: #ffffff;
  cursor: pointer;
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.18);
}

.send-btn.active:hover,
.stop-btn:hover {
  transform: translateY(-1px);
}

.stop-btn {
  background: #17181c;
  color: #ffffff;
  cursor: pointer;
  box-shadow: 0 8px 18px rgba(23, 24, 28, 0.18);
}

.stop-icon {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: currentColor;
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

html[data-theme='dark'] .attachment-pill__name,
html[data-theme='dark'] .mode-label,
html[data-theme='dark'] .tools-label {
  color: #f8fafc;
}

html[data-theme='dark'] .attachment-pill__meta,
html[data-theme='dark'] .mode-description,
html[data-theme='dark'] .tools-description {
  color: rgba(226, 232, 240, 0.72);
}

html[data-theme='dark'] .attachment-pill__remove {
  background: rgba(15, 23, 42, 0.88);
  color: rgba(248, 250, 252, 0.9);
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 8px 18px rgba(2, 6, 23, 0.34);
}

.capability-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  min-height: 28px;
  margin: 0 0 4px;
}

.capability-chip {
  --capability-border: rgba(37, 99, 235, 0.22);
  --capability-surface: rgba(239, 246, 255, 0.96);
  --capability-ink: #1d4ed8;
  --capability-hover: rgba(37, 99, 235, 0.12);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: min(100%, 260px);
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--capability-border);
  border-radius: 7px;
  background: var(--capability-surface);
  color: var(--capability-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}

.capability-chip__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.capability-chip__remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-right: -5px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: currentColor;
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
}

.capability-chip__remove:hover:not(:disabled) {
  background: var(--capability-hover);
}

.capability-chip__remove:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 1px;
}

.capability-error {
  max-width: 100%;
  overflow: hidden;
  color: #c2410c;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

html[data-theme='dark'] .capability-chip {
  --capability-border: rgba(96, 165, 250, 0.3);
  --capability-surface: rgba(30, 64, 175, 0.24);
  --capability-ink: #93c5fd;
  --capability-hover: rgba(96, 165, 250, 0.18);
}

html[data-theme='dark'] .attachment-pill__remove:hover:not(:disabled) {
  background: rgba(30, 41, 59, 0.96);
  color: #ffffff;
}

html[data-theme='dark'] .mode-trigger {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(255, 255, 255, 0.08);
  color: #f8fafc;
  box-shadow:
    0 8px 20px rgba(2, 6, 23, 0.24),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

html[data-theme='dark'] .mode-trigger__icon {
  color: rgba(248, 250, 252, 0.7);
}

html[data-theme='dark'] .mode-menu,
html[data-theme='dark'] .tools-menu,
html[data-theme='dark'] .tools-submenu {
  border-color: rgba(255, 255, 255, 0.08);
  background: rgba(20, 24, 32, 0.96);
  box-shadow:
    0 30px 60px rgba(2, 6, 23, 0.4),
    0 10px 28px rgba(2, 6, 23, 0.26);
}

html[data-theme='dark'] .mode-option:hover,
html[data-theme='dark'] .tools-option:hover:not(:disabled),
html[data-theme='dark'] .mode-option.active,
html[data-theme='dark'] .tools-option.active {
  background: rgba(255, 255, 255, 0.05);
}

html[data-theme='dark'] .tools-option {
  color: #f8fafc;
}

html[data-theme='dark'] .tools-option__icon,
html[data-theme='dark'] .tools-option__arrow {
  color: rgba(248, 250, 252, 0.84);
}

html[data-theme='dark'] .send-btn {
  background: #5a5f69;
  color: #f5f5f5;
}

html[data-theme='dark'] .send-btn.active,
html[data-theme='dark'] .stop-btn {
  background: #f3f4f6;
  color: #111318;
}

@media (max-width: 720px) {
  .bottom-prompt {
    padding: 0 18px 18px;
  }

  .input-box {
    border-radius: 22px;
    padding: 10px 10px 12px 14px;
  }

  .attachment-strip {
    flex-direction: column;
  }

  .attachment-pill {
    max-width: 100%;
  }

  .attachment-pill__media {
    flex-basis: 50px;
    width: 50px;
    height: 50px;
  }

  .action-bar {
    gap: 10px;
  }

  .right-actions {
    gap: 8px;
  }

  .mode-trigger {
    min-width: 0;
    padding: 0 6px 0 10px;
  }

  .mode-trigger__label {
    font-size: 13px;
  }

  .mode-menu {
    width: min(228px, calc(100vw - 40px));
    border-radius: 14px;
    padding: 6px;
  }

  .tools-menu {
    width: min(216px, calc(100vw - 36px));
  }

  .tools-submenu {
    left: 0;
    top: auto;
    bottom: calc(100% + 8px);
    width: min(204px, calc(100vw - 36px));
  }
}
</style>
