<script setup lang="ts">
import { Check, FileDiff, ShieldCheck, X } from '@vicons/tabler'
import { NButton, NIcon } from 'naive-ui'
import type { PendingWorkspaceChange } from '../../composables/workspace-change'

defineProps<{
  change: PendingWorkspaceChange | null
}>()

const emit = defineEmits<{
  (event: 'approve'): void
  (event: 'approve-all'): void
  (event: 'reject'): void
  (event: 'view-changes'): void
}>()
</script>

<template>
  <transition name="approval-bar">
    <section
      v-if="change"
      class="workspace-approval"
      role="alertdialog"
      aria-labelledby="workspace-approval-title"
      aria-describedby="workspace-approval-description"
    >
      <div class="approval-icon" aria-hidden="true">
        <n-icon :component="FileDiff" size="19" />
      </div>

      <div class="approval-copy">
        <div id="workspace-approval-title" class="approval-title">确认修改文件</div>
        <div id="workspace-approval-description" class="approval-description">
          <code :title="change.path">{{ change.path }}</code>
          <span class="operation">{{ change.operation === 'create' ? '新建' : '修改' }}</span>
          <span class="additions">+{{ change.additions }}</span>
          <span class="deletions">-{{ change.deletions }}</span>
        </div>
      </div>

      <div class="approval-actions">
        <n-button quaternary size="small" @click="emit('view-changes')">
          <template #icon><n-icon :component="FileDiff" /></template>
          查看变更
        </n-button>
        <n-button quaternary size="small" @click="emit('reject')">
          <template #icon><n-icon :component="X" /></template>
          拒绝
        </n-button>
        <n-button secondary size="small" type="primary" @click="emit('approve-all')">
          <template #icon><n-icon :component="ShieldCheck" /></template>
          应用并允许
        </n-button>
        <n-button size="small" type="primary" @click="emit('approve')">
          <template #icon><n-icon :component="Check" /></template>
          应用
        </n-button>
      </div>
    </section>
  </transition>
</template>

<style scoped>
.workspace-approval {
  flex: 0 0 auto;
  width: min(772px, calc(100% - 48px));
  min-height: 58px;
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  margin: 0 auto 10px;
  padding: 9px 10px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 16px;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.98), rgba(250, 250, 252, 0.98)),
    radial-gradient(circle at top left, rgba(59, 130, 246, 0.06), transparent 36%);
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.08);
}

.approval-icon {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 7px;
  background: color-mix(in srgb, var(--n-primary-color) 12%, transparent);
  color: var(--n-primary-color);
}

.approval-copy { min-width: 0; }
.approval-title { color: var(--n-text-color-1); font-size: 13px; font-weight: 700; line-height: 1.35; }
.approval-description { min-width: 0; display: flex; align-items: center; gap: 7px; margin-top: 3px; color: var(--n-text-color-3); font-size: 11px; }
.approval-description code { min-width: 0; max-width: 360px; overflow: hidden; color: var(--n-text-color-2); font: 11px/1.4 'Fira Code', monospace; text-overflow: ellipsis; white-space: nowrap; }
.operation { padding: 1px 5px; border-radius: 4px; background: var(--n-color-hover); }
.additions, .deletions { font: 700 11px/1.4 'Fira Code', monospace; }
.additions { color: #16803c; }
.deletions { color: #c33131; }
.approval-actions { display: flex; align-items: center; gap: 5px; }

.approval-bar-enter-active, .approval-bar-leave-active { transition: opacity .16s ease, transform .18s ease; }
.approval-bar-enter-from, .approval-bar-leave-to { opacity: 0; transform: translateY(6px); }

html[data-theme='dark'] .workspace-approval {
  border-color: rgba(255, 255, 255, 0.08);
  background:
    linear-gradient(180deg, rgba(34, 36, 42, 0.98), rgba(28, 30, 36, 0.98)),
    radial-gradient(circle at top left, rgba(96, 165, 250, 0.1), transparent 38%);
  box-shadow: 0 14px 30px rgba(2, 6, 23, 0.3);
}

@media (max-width: 720px) {
  .workspace-approval { width: calc(100% - 36px); grid-template-columns: 30px minmax(0, 1fr); padding: 8px; }
  .approval-icon { width: 30px; height: 30px; }
  .approval-actions { grid-column: 1 / -1; justify-content: flex-end; padding-top: 2px; }
  .approval-description code { max-width: min(52vw, 320px); }
}

@media (max-width: 560px) {
  .approval-actions { display: grid; grid-template-columns: 1fr 1fr; }
  .approval-actions :deep(.n-button) { min-width: 0; padding: 0 8px; }
}
</style>
