<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { AuthUser } from '../../api/auth'
import type { SessionRecord } from '../../db/chat'

const props = defineProps<{
  collapsed: boolean
  historyItems: SessionRecord[]
  activeSessionId: string | null
  generatingSessionIds: string[]
  currentUser: AuthUser | null
}>()

const emit = defineEmits<{
  (e: 'create'): void
  (e: 'select', sessionId: string): void
  (e: 'delete', sessionId: string): void
  (e: 'rename', sessionId: string, title: string): void
  (e: 'collapse'): void
  (e: 'open-metrics'): void
  (e: 'open-developer'): void
  (e: 'open-knowledge'): void
  (e: 'logout'): void
}>()

const openedMenuSessionId = ref<string | null>(null)
const isDeveloperMenuOpen = ref(false)
const searchQuery = ref('')
const editingSessionId = ref<string | null>(null)
const editingTitle = ref('')
const renameInputRef = ref<HTMLInputElement | null>(null)
const generatingSessionIdSet = computed(() => new Set(props.generatingSessionIds))

watch(() => props.generatingSessionIds, (sessionIds) => {
  if (openedMenuSessionId.value && sessionIds.includes(openedMenuSessionId.value)) {
    openedMenuSessionId.value = null
  }
})

const filteredHistoryItems = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  if (!query) {
    return props.historyItems
  }

  return props.historyItems.filter((item) =>
    [item.title, item.preview, item.customTitle]
      .filter((value): value is string => Boolean(value))
      .some((value) => value.toLowerCase().includes(query))
  )
})

const userDisplayName = computed(() => props.currentUser?.name?.trim() || props.currentUser?.email || 'Account')
const userSecondaryText = computed(() => props.currentUser?.email || '已登录')

const toggleSessionMenu = (sessionId: string) => {
  isDeveloperMenuOpen.value = false
  openedMenuSessionId.value = openedMenuSessionId.value === sessionId ? null : sessionId
}

const closeMenus = () => {
  openedMenuSessionId.value = null
  isDeveloperMenuOpen.value = false
}

const handleSelect = (sessionId: string) => {
  if (editingSessionId.value === sessionId) {
    return
  }

  emit('select', sessionId)
}

const handleDelete = (sessionId: string) => {
  if (editingSessionId.value === sessionId) {
    editingSessionId.value = null
    editingTitle.value = ''
  }

  openedMenuSessionId.value = null
  emit('delete', sessionId)
}

const stopRename = () => {
  editingSessionId.value = null
  editingTitle.value = ''
}

const startRename = async (session: SessionRecord) => {
  closeMenus()
  editingSessionId.value = session.id
  editingTitle.value = session.customTitle ?? session.title
  await nextTick()
  renameInputRef.value?.focus()
  renameInputRef.value?.select()
}

const commitRename = () => {
  const sessionId = editingSessionId.value
  if (!sessionId) {
    return
  }

  emit('rename', sessionId, editingTitle.value)
  stopRename()
}

const handleRenameKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Enter') {
    event.preventDefault()
    commitRename()
    return
  }

  if (event.key === 'Escape') {
    event.preventDefault()
    stopRename()
  }
}

const toggleDeveloperMenu = () => {
  openedMenuSessionId.value = null
  isDeveloperMenuOpen.value = !isDeveloperMenuOpen.value
}

const handleOpenMetrics = () => {
  isDeveloperMenuOpen.value = false
  emit('open-metrics')
}

const handleOpenDeveloper = () => {
  isDeveloperMenuOpen.value = false
  emit('open-developer')
}

const handleLogout = () => {
  isDeveloperMenuOpen.value = false
  emit('logout')
}

const handleWindowPointerDown = (event: PointerEvent) => {
  const target = event.target
  if (!(target instanceof Element)) {
    return
  }

  const isRenameInteraction = Boolean(target.closest('.history-rename-form'))
  if (editingSessionId.value && !isRenameInteraction) {
    commitRename()
  }

  if (
    target.closest('.history-item-menu') ||
    target.closest('.history-menu-trigger') ||
    isRenameInteraction ||
    target.closest('.developer-menu') ||
    target.closest('.search-shell') ||
    target.closest('.user-profile')
  ) {
    return
  }

  closeMenus()
}

onMounted(() => {
  window.addEventListener('pointerdown', handleWindowPointerDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', handleWindowPointerDown)
})
</script>

<template>
  <aside class="sidebar" :class="{ collapsed }">
    <div class="sidebar-inner">
      <div class="sidebar-header">
        <button class="new-chat-btn" @click="emit('create')">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 4V20M4 12H20"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span class="new-chat-label">新对话</span>
        </button>
        <button class="icon-btn collapse-toggle" title="收起侧边栏" @click="emit('collapse')">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <path
              d="M15 19l-7-7 7-7"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>

      <button class="knowledge-entry-btn" type="button" @click="emit('open-knowledge')">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M5 5.75C5 4.78 5.78 4 6.75 4H18.5V19.5H6.75C5.78 19.5 5 18.72 5 17.75V5.75Z"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linejoin="round"
          />
          <path d="M8 8H15.5M8 11.5H15.5M8 15H12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
        <span>我的资料库</span>
      </button>

      <div class="search-shell">
        <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <input
          v-model="searchQuery"
          class="search-input"
          type="text"
          placeholder="搜索对话"
          aria-label="搜索对话"
        />
      </div>

      <div class="history-list">
        <div class="history-group">最近会话</div>
        <div
          v-for="item in filteredHistoryItems"
          :key="item.id"
          class="history-item"
          :class="{
            active: item.id === activeSessionId,
            generating: generatingSessionIdSet.has(item.id),
            'menu-open': openedMenuSessionId === item.id
          }"
          @click="handleSelect(item.id)"
        >
          <span v-if="editingSessionId !== item.id" class="truncate">{{ item.title }}</span>
          <form v-else class="history-rename-form" @submit.prevent="commitRename" @click.stop @pointerdown.stop>
            <input
              ref="renameInputRef"
              v-model="editingTitle"
              class="history-rename-input"
              type="text"
              maxlength="80"
              @keydown="handleRenameKeydown"
            />
          </form>

          <div class="history-item-actions">
            <span
              v-if="generatingSessionIdSet.has(item.id)"
              class="history-loading-bubble"
              role="status"
              aria-label="正在生成回答"
            >
              <span class="history-loading-spinner" aria-hidden="true"></span>
            </span>
            <button
              v-else
              class="history-menu-trigger"
              type="button"
              title="更多操作"
              aria-label="更多操作"
              :aria-expanded="openedMenuSessionId === item.id"
              @click.stop="toggleSessionMenu(item.id)"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <path d="M5.5 12a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0Z" fill="currentColor" />
                <path d="M13.5 12a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0Z" fill="currentColor" />
                <path d="M21.5 12a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0Z" fill="currentColor" />
              </svg>
            </button>

            <div
              v-if="openedMenuSessionId === item.id && !generatingSessionIdSet.has(item.id)"
              class="history-item-menu"
              @click.stop
            >
              <button class="history-menu-item" type="button" @click="startRename(item)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M4 20h4l10.5-10.5a2.12 2.12 0 1 0-3-3L5 17v3Z"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <path
                    d="M13.5 6.5l3 3"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
                <span>重命名</span>
              </button>

              <button class="history-menu-item danger" type="button" @click="handleDelete(item.id)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M3 6h18"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <path
                    d="M8 6V4h8v2"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <path
                    d="M19 6l-1 14H6L5 6"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <path
                    d="M10 11v6M14 11v6"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
                <span>删除</span>
              </button>
            </div>
          </div>
        </div>

        <div v-if="filteredHistoryItems.length === 0" class="history-empty">
          {{ searchQuery.trim() ? '没有找到匹配的对话' : '还没有会话' }}
        </div>
      </div>

      <div class="sidebar-footer">
        <div class="developer-entry">
          <button
            class="user-profile"
            type="button"
            :aria-expanded="isDeveloperMenuOpen"
            @click="toggleDeveloperMenu"
          >
            <span class="user-profile__content">
              <strong>{{ userDisplayName }}</strong>
              <small>{{ userSecondaryText }}</small>
            </span>
            <span class="user-profile__chevron" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <path
                  d="M7 10l5 5 5-5"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          </button>

          <div v-if="isDeveloperMenuOpen" class="developer-menu">
            <button class="developer-menu__item" type="button" @click="handleOpenMetrics">
              <strong>性能指标</strong>
              <small>查看消息数量与 Markdown 渲染耗时</small>
            </button>

            <button class="developer-menu__item" type="button" @click="handleOpenDeveloper">
              <strong>开发者指标面板</strong>
              <small>查看token消耗量</small>
            </button>

            <button class="developer-menu__item danger" type="button" @click="handleLogout">
              <strong>退出登录</strong>
            </button>
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  width: 260px;
  background-color: #f7f7f9;
  transition: width 0.3s cubic-bezier(0.25, 0.8, 0.25, 1);
  overflow: hidden;
  flex-shrink: 0;
  border-right: 1px solid rgba(0, 0, 0, 0.06);
}

html[data-theme='dark'] .sidebar {
  background-color: #202123;
  border-right-color: rgba(255, 255, 255, 0.06);
}

.sidebar.collapsed {
  width: 0;
  border-right: none;
}

.sidebar-inner {
  width: 260px;
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 16px 12px;
  box-sizing: border-box;
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.knowledge-entry-btn {
  width: 100%;
  min-height: 38px;
  margin-bottom: 12px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--n-text-color);
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease;
}

.knowledge-entry-btn:hover {
  background: var(--n-color-hover);
  border-color: rgba(0, 0, 0, 0.14);
}

.new-chat-btn {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  background: white;
  color: var(--n-text-color);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: all 0.2s;
  flex: 1;
}

.new-chat-btn:hover {
  background: var(--n-color-hover);
  border-color: rgba(0, 0, 0, 0.15);
}

html[data-theme='dark'] .new-chat-btn {
  background: #2a2b32;
  border-color: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .knowledge-entry-btn {
  background: rgba(42, 43, 50, 0.72);
  border-color: rgba(255, 255, 255, 0.08);
}

.new-chat-label {
  margin-left: 8px;
}

.collapse-toggle {
  margin-left: 8px;
  padding: 8px;
  color: var(--n-text-color-3);
  border: none;
  background: transparent;
  cursor: pointer;
  border-radius: 8px;
  transition: background 0.2s;
}

.collapse-toggle:hover {
  background: rgba(0, 0, 0, 0.06);
  color: var(--n-text-color);
}

html[data-theme='dark'] .collapse-toggle:hover {
  background: rgba(255, 255, 255, 0.08);
}

.search-shell {
  position: relative;
  display: flex;
  align-items: center;
  margin-bottom: 12px;
}

.search-icon {
  position: absolute;
  left: 12px;
  color: var(--n-text-color-3);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 38px;
  border-radius: 10px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  background: rgba(255, 255, 255, 0.9);
  color: var(--n-text-color);
  padding: 0 12px 0 36px;
  font-size: 13px;
  outline: none;
  transition: border-color 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
}

.search-input::placeholder {
  color: var(--n-text-color-3);
}

.search-input:focus {
  border-color: rgba(15, 23, 42, 0.14);
  box-shadow: 0 0 0 3px rgba(15, 23, 42, 0.08);
}

html[data-theme='dark'] .search-input {
  background: rgba(42, 43, 50, 0.92);
  border-color: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .search-input:focus {
  border-color: rgba(255, 255, 255, 0.14);
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.08);
}

.history-list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.history-list::-webkit-scrollbar {
  width: 4px;
}

.history-list::-webkit-scrollbar-thumb {
  background: rgba(0, 0, 0, 0.12);
  border-radius: 4px;
}

.history-group {
  font-size: 12px;
  color: var(--n-text-color-3);
  padding: 12px 10px 4px;
  font-weight: 600;
}

.history-item {
  padding: 10px 12px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 14px;
  color: var(--n-text-color-2);
  transition: all 0.2s ease;
  margin: 1px 0;
  display: flex;
  align-items: center;
  gap: 8px;
  position: relative;
}

.history-item:hover {
  background: rgba(0, 0, 0, 0.04);
  color: var(--n-text-color);
}

.history-item.active {
  background: rgba(0, 0, 0, 0.06);
  color: var(--n-text-color);
  font-weight: 500;
}

html[data-theme='dark'] .history-item.active {
  background: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .history-item:hover {
  background: rgba(255, 255, 255, 0.05);
}

.truncate {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: block;
  flex: 1;
}

.history-rename-form {
  flex: 1;
  min-width: 0;
}

.history-rename-input {
  width: 100%;
  height: 32px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  background: rgba(255, 255, 255, 0.95);
  color: var(--n-text-color);
  padding: 0 10px;
  font-size: 14px;
  outline: none;
  box-shadow: 0 0 0 3px rgba(15, 23, 42, 0.06);
}

html[data-theme='dark'] .history-rename-input {
  background: rgba(32, 33, 35, 0.92);
  border-color: rgba(255, 255, 255, 0.14);
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.06);
}

.history-item-actions {
  position: relative;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  align-items: center;
  flex-shrink: 0;
}

.history-loading-bubble {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #2563eb;
  background: rgba(37, 99, 235, 0.11);
  flex-shrink: 0;
}

.history-loading-spinner {
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: history-loading-spin 0.72s linear infinite;
}

html[data-theme='dark'] .history-loading-bubble {
  color: #93c5fd;
  background: rgba(96, 165, 250, 0.16);
}

@keyframes history-loading-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .history-loading-spinner {
    animation: none;
  }
}

.history-menu-trigger {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: var(--n-text-color-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transition: opacity 0.2s ease, visibility 0.2s ease, background 0.2s ease, color 0.2s ease;
  flex-shrink: 0;
}

.history-item:hover .history-menu-trigger,
.history-item.active .history-menu-trigger,
.history-item.menu-open .history-menu-trigger {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
}

.history-menu-trigger:hover,
.history-item.menu-open .history-menu-trigger {
  background: rgba(0, 0, 0, 0.08);
  color: var(--n-text-color);
}

html[data-theme='dark'] .history-menu-trigger:hover,
html[data-theme='dark'] .history-item.menu-open .history-menu-trigger {
  background: rgba(255, 255, 255, 0.08);
}

.history-item-menu,
.developer-menu {
  position: absolute;
  right: 0;
  min-width: 220px;
  padding: 8px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid rgba(0, 0, 0, 0.06);
  box-shadow: 0 18px 40px rgba(15, 23, 42, 0.16);
  backdrop-filter: blur(16px);
  z-index: 20;
}

.history-item-menu {
  top: calc(100% + 8px);
}

.developer-menu {
  bottom: calc(100% + 10px);
}

html[data-theme='dark'] .history-item-menu,
html[data-theme='dark'] .developer-menu {
  background: rgba(42, 43, 50, 0.96);
  border-color: rgba(255, 255, 255, 0.08);
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35);
}

.history-menu-item,
.developer-menu__item {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--n-text-color);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  cursor: pointer;
  font-size: 14px;
  text-align: left;
  transition: background 0.2s ease, color 0.2s ease;
}

.developer-menu__item {
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.history-menu-item svg {
  flex-shrink: 0;
  transform: translateY(-0.5px);
}

.history-menu-item:hover,
.developer-menu__item:hover:not(:disabled) {
  background: rgba(0, 0, 0, 0.05);
}

html[data-theme='dark'] .history-menu-item:hover,
html[data-theme='dark'] .developer-menu__item:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.08);
}

.history-menu-item.danger {
  color: #d14343;
}

.history-empty {
  margin-top: 8px;
  padding: 14px 12px;
  border-radius: 10px;
  color: var(--n-text-color-3);
  font-size: 13px;
  line-height: 1.5;
  background: rgba(0, 0, 0, 0.03);
}

html[data-theme='dark'] .history-empty {
  background: rgba(255, 255, 255, 0.04);
}

.developer-menu__item strong {
  font-size: 14px;
}

.developer-menu__item small {
  color: var(--n-text-color-3);
  line-height: 1.5;
}

.developer-menu__item.danger strong {
  color: #dc2626;
}

.developer-menu__item.danger:hover {
  background: rgba(220, 38, 38, 0.08);
}

.developer-menu__item:disabled {
  opacity: 0.52;
  cursor: not-allowed;
}

.sidebar-footer {
  position: relative;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid rgba(0, 0, 0, 0.05);
}

html[data-theme='dark'] .sidebar-footer {
  border-top-color: rgba(255, 255, 255, 0.06);
}

.developer-entry {
  position: relative;
}

.user-profile {
  width: 100%;
  border: 1px solid transparent;
  background: transparent;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  cursor: pointer;
  font-size: 14px;
  font-weight: 600;
  color: var(--n-text-color);
  transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}

.user-profile:hover,
.user-profile[aria-expanded='true'] {
  background: rgba(0, 0, 0, 0.04);
  border-color: rgba(0, 0, 0, 0.04);
}

html[data-theme='dark'] .user-profile:hover,
html[data-theme='dark'] .user-profile[aria-expanded='true'] {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.05);
}

.user-profile__content {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  min-width: 0;
}

.user-profile__content strong {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
  max-width: 172px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-profile__content small {
  color: var(--n-text-color-3);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  max-width: 172px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-profile__chevron {
  margin-left: auto;
  color: var(--n-text-color-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.2s ease, color 0.2s ease;
}

.user-profile[aria-expanded='true'] .user-profile__chevron {
  transform: rotate(180deg);
  color: var(--n-text-color);
}
</style>
