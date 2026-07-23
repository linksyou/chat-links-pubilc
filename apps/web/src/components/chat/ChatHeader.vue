<script setup lang="ts">
import { computed, h, ref } from 'vue'
import { ChevronDown, Code, FileDiff, Lock, ShieldCheck } from '@vicons/tabler'
import { NBadge, NButton, NDropdown, NIcon } from 'naive-ui'
import type { WorkspaceApprovalMode } from '../../composables/workspace-change'

const props = defineProps<{
  chatStarted: boolean
  compactLeft?: boolean
  workspaceConnected: boolean
  workspaceName: string
  approvalMode: WorkspaceApprovalMode
  changeCount: number
  changesOpen: boolean
}>()

const emit = defineEmits<{
  (event: 'update:approvalMode', value: WorkspaceApprovalMode): void
  (event: 'toggle-changes'): void
}>()
const permissionOpen = ref(false)
const permissionLabel = computed(() => props.approvalMode === 'full-access' ? 'Full access' : 'Ask to edit')
const icon = (component: typeof Lock) => () => h(NIcon, { component, size: 17 })
const permissionOptions = computed(() => [
  { key: 'ask', label: 'Ask to edit: review every diff', icon: icon(Lock) },
  { key: 'full-access', label: 'Full access: read and write directly', icon: icon(ShieldCheck) }
])
const selectPermission = (key: string | number) => {
  if (key === 'ask' || key === 'full-access') emit('update:approvalMode', key)
  permissionOpen.value = false
}
</script>

<template>
  <header class="top-nav" :class="{ 'chat-top-nav': chatStarted, compact: compactLeft }">
    <div v-if="chatStarted" class="model-selector">
      <n-icon :component="Code" size="18" aria-hidden="true" />
      ChatLinks Agent
      <span class="badge">Stream</span>
    </div>
    <div v-if="workspaceConnected" class="workspace-actions">
      <span class="workspace-name" :title="workspaceName">{{ workspaceName }}</span>
      <n-dropdown
        trigger="click"
        placement="bottom-end"
        :options="permissionOptions"
        :show="permissionOpen"
        @clickoutside="permissionOpen = false"
        @select="selectPermission"
      >
        <n-button size="small" quaternary class="permission-button" @click="permissionOpen = !permissionOpen">
          <template #icon><n-icon :component="approvalMode === 'full-access' ? ShieldCheck : Lock" /></template>
          <span class="permission-label">{{ permissionLabel }}</span>
          <n-icon :component="ChevronDown" size="14" aria-hidden="true" />
        </n-button>
      </n-dropdown>
      <n-badge :value="changeCount" :max="99" :show="changeCount > 0">
        <n-button size="small" :type="changesOpen ? 'primary' : 'default'" :secondary="changesOpen" :aria-pressed="changesOpen" @click="emit('toggle-changes')">
          <template #icon><n-icon :component="FileDiff" /></template>
          Changes
        </n-button>
      </n-badge>
    </div>
  </header>
</template>

<style scoped>
.top-nav {
  height: 50px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 1;
  min-width: 0;
  flex-shrink: 0;
  padding: 0 24px;
  z-index: 10;
}

.top-nav.compact {
  padding-left: 8px;
}

.chat-top-nav {
  border-bottom: 1px solid var(--n-border-color);
}

.model-selector {
  font-size: 15px;
  font-weight: 600;
  color: var(--n-text-color);
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4px 10px;
  border-radius: 8px;
  margin-left: -6px;
}

.workspace-actions { display: flex; align-items: center; justify-content: flex-end; gap: 5px; min-width: 0; }
.workspace-name { max-width: 150px; margin-right: 4px; overflow: hidden; color: var(--n-text-color-3); font: 12px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace; text-overflow: ellipsis; white-space: nowrap; }
.permission-button :deep(.n-button__content) { gap: 5px; }

.badge {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(37, 99, 235, 0.12);
  color: #1d4ed8;
  font-weight: 800;
  margin-left: 8px;
}

html[data-theme='dark'] .badge {
  background: rgba(96, 165, 250, 0.2);
  color: #93c5fd;
}

@media (max-width: 720px) {
  .workspace-name, .permission-label { display: none; }
  .top-nav { padding-right: 12px; }
}
</style>
