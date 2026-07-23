<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, ChevronRight, FileCode, FileDiff, Trash, X } from '@vicons/tabler'
import { NButton, NIcon, NScrollbar } from 'naive-ui'
import type {
  AppliedWorkspaceChange,
  PendingWorkspaceChange
} from '../../composables/workspace-change'
import {
  createWorkspaceDiffDisplayRows,
  type WorkspaceDiffDisplayRow
} from './workspace-diff-display'

const props = defineProps<{
  open: boolean
  changes: AppliedWorkspaceChange[]
  pendingChange?: PendingWorkspaceChange | null
}>()
const emit = defineEmits<{
  (event: 'clear'): void
  (event: 'close'): void
}>()
const expandedIds = ref(new Set<string>())

type ReviewChange = PendingWorkspaceChange & {
  id: string
  pending: boolean
  rows: WorkspaceDiffDisplayRow[]
}

const reviewChanges = computed<ReviewChange[]>(() => [
  ...(props.pendingChange
    ? [{
        ...props.pendingChange,
        id: 'pending-workspace-change',
        pending: true,
        rows: createWorkspaceDiffDisplayRows(props.pendingChange.lines)
      }]
    : []),
  ...props.changes.map((change) => ({
    ...change,
    pending: false,
    rows: createWorkspaceDiffDisplayRows(change.lines)
  }))
])

watch(() => props.pendingChange, (change) => {
  if (change) expandedIds.value = new Set(['pending-workspace-change', ...expandedIds.value])
})

watch(() => props.changes[0]?.id, (id) => {
  if (id) expandedIds.value = new Set([id, ...expandedIds.value])
})

const totals = computed(() => reviewChanges.value.reduce((sum, change) => ({
  additions: sum.additions + change.additions,
  deletions: sum.deletions + change.deletions
}), { additions: 0, deletions: 0 }))

const toggle = (id: string) => {
  const next = new Set(expandedIds.value)
  next.has(id) ? next.delete(id) : next.add(id)
  expandedIds.value = next
}
</script>

<template>
  <transition name="changes-panel">
    <aside v-if="open" class="changes-panel" aria-label="Workspace changes">
      <header class="panel-header">
        <div>
          <div class="panel-title"><n-icon :component="FileDiff" /> Changes</div>
          <div class="panel-summary">
            <template v-if="pendingChange">1 待审批 · {{ changes.length }} 已应用</template>
            <template v-else>{{ changes.length }} {{ changes.length === 1 ? 'file write' : 'file writes' }}</template>
            <span class="additions">+{{ totals.additions }}</span>
            <span class="deletions">-{{ totals.deletions }}</span>
          </div>
        </div>
        <div class="panel-actions">
          <n-button v-if="changes.length" quaternary circle size="small" aria-label="Clear changes" title="Clear changes" @click="emit('clear')"><template #icon><n-icon :component="Trash" /></template></n-button>
          <n-button quaternary circle size="small" aria-label="Close changes" @click="emit('close')"><template #icon><n-icon :component="X" /></template></n-button>
        </div>
      </header>
      <n-scrollbar class="panel-scroll" x-scrollable>
        <div v-if="reviewChanges.length" class="change-list">
          <section v-for="change in reviewChanges" :key="change.id" class="change-card" :class="{ pending: change.pending }">
            <button class="change-toggle" :aria-expanded="expandedIds.has(change.id)" @click="toggle(change.id)">
              <n-icon :component="expandedIds.has(change.id) ? ChevronDown : ChevronRight" size="16" />
              <n-icon :component="FileCode" size="17" class="file-icon" aria-hidden="true" />
              <code :title="change.path">{{ change.path }}</code>
              <span class="operation" :class="{ pending: change.pending }">
                {{ change.pending ? '待审批' : change.operation === 'create' ? 'new' : 'modified' }}
              </span>
              <span class="file-counts">
                <span class="counts additions">+{{ change.additions }}</span>
                <span class="counts deletions">-{{ change.deletions }}</span>
              </span>
            </button>
            <div v-if="expandedIds.has(change.id)" class="diff">
              <div v-if="change.rows.length" class="diff-lines">
                <template v-for="(row, index) in change.rows" :key="`${change.id}-${index}`">
                  <div v-if="row.type === 'collapsed'" class="diff-collapse">
                    {{ row.count }} 行未修改
                  </div>
                  <div v-else class="diff-line" :class="row.type">
                    <span class="line-number old">{{ row.oldLine ?? '' }}</span>
                    <span class="line-number new">{{ row.newLine ?? '' }}</span>
                    <span class="marker">{{ row.type === 'add' ? '+' : row.type === 'remove' ? '-' : ' ' }}</span>
                    <code>{{ row.content || ' ' }}</code>
                  </div>
                </template>
              </div>
              <div v-else class="empty-file">No line changes</div>
            </div>
          </section>
        </div>
        <div v-else class="empty-state">
          <n-icon :component="FileDiff" size="28" />
          <strong>No changes yet</strong>
          <span>Files written by the agent will appear here for review.</span>
        </div>
      </n-scrollbar>
    </aside>
  </transition>
</template>

<style scoped>
.changes-panel { width: min(620px, 48vw); min-width: 420px; height: 100%; display: flex; flex-direction: column; border-left: 1px solid var(--n-border-color); background: var(--n-color); box-shadow: -8px 0 24px rgba(15,23,42,.04); z-index: 20; }
.panel-header { min-height: 66px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 12px 10px 16px; border-bottom: 1px solid var(--n-border-color); }
.panel-title { display: flex; align-items: center; gap: 7px; font-size: 14px; font-weight: 700; }
.panel-summary { margin-top: 3px; color: var(--n-text-color-3); font-size: 11px; }
.panel-actions { display: flex; gap: 2px; }
.additions { color: #16803c; } .deletions { color: #c33131; }
.panel-summary span { margin-left: 7px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-weight: 700; }
.panel-scroll { flex: 1; min-height: 0; }
.change-list { min-width: 560px; padding: 10px 12px 16px; }
.change-card { overflow: hidden; margin-bottom: 8px; border: 1px solid var(--n-border-color); border-radius: 8px; background: var(--n-card-color); }
.change-card.pending { border-color: color-mix(in srgb, var(--n-primary-color) 42%, var(--n-border-color)); }
.change-toggle { width: 100%; min-height: 42px; display: grid; grid-template-columns: 18px 20px minmax(180px,1fr) auto auto; align-items: center; gap: 7px; padding: 7px 10px; border: 0; background: transparent; color: var(--n-text-color-2); cursor: pointer; text-align: left; }
.change-toggle:hover, .change-toggle:focus-visible { background: var(--n-color-hover); outline: none; }
.change-toggle code { overflow: hidden; color: var(--n-text-color-1); font: 12px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace; text-overflow: ellipsis; white-space: nowrap; }
.file-icon { color: var(--n-text-color-3); }
.operation { padding: 1px 5px; border-radius: 4px; background: var(--n-color-hover); color: var(--n-text-color-3); font-size: 10px; }
.operation.pending { background: color-mix(in srgb, var(--n-primary-color) 12%, transparent); color: var(--n-primary-color); font-weight: 700; }
.counts { font: 700 10px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace; }
.file-counts { display: flex; gap: 5px; }
.diff { overflow: auto; border-top: 1px solid var(--n-border-color); background: color-mix(in srgb, var(--n-code-color) 72%, var(--n-color) 28%); }
.diff-lines { min-width: max-content; padding: 5px 0; }
.diff-line { position: relative; min-width: 550px; display: grid; grid-template-columns: 42px 42px 20px minmax(420px,1fr); min-height: 24px; color: var(--n-text-color-2); font: 12px/24px ui-monospace, SFMono-Regular, Consolas, monospace; border-left: 3px solid transparent; }
.diff-line.add { border-left-color: #1f8f46; background: color-mix(in srgb,#22a455 16%,transparent); }
.diff-line.remove { border-left-color: #d03b3b; background: color-mix(in srgb,#d84a4a 16%,transparent); }
.line-number { padding: 0 8px 0 4px; border-right: 1px solid color-mix(in srgb, var(--n-border-color) 72%, transparent); color: var(--n-text-color-3); text-align: right; user-select: none; }
.marker { color: var(--n-text-color-3); text-align: center; user-select: none; } .add .marker { color:#16803c; } .remove .marker { color:#c33131; }
.diff-line code { display: block; padding: 0 12px 0 2px; color: inherit; font: inherit; white-space: pre; }
.diff-collapse { min-width: 550px; height: 32px; display: flex; align-items: center; padding: 0 12px; margin: 4px 6px; border-radius: 6px; background: color-mix(in srgb, var(--n-text-color-3) 9%, transparent); color: var(--n-text-color-3); font-size: 12px; }
.empty-file { padding: 18px; color: var(--n-text-color-3); font-size: 11px; text-align: center; }
.empty-state { height: 260px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; color: var(--n-text-color-3); text-align: center; }
.empty-state strong { color: var(--n-text-color-2); font-size: 13px; } .empty-state span { max-width: 250px; font-size: 12px; line-height: 1.5; }
.changes-panel-enter-active,.changes-panel-leave-active { transition: width .2s ease, min-width .2s ease, opacity .16s ease, transform .2s ease; }
.changes-panel-enter-from,.changes-panel-leave-to { width: 0; min-width: 0; opacity: 0; transform: translateX(20px); }
@media (max-width: 980px) { .changes-panel { position: absolute; inset: 0 0 0 auto; width: min(620px,100vw); max-width: 100%; min-width: 0; box-shadow: -16px 0 40px rgba(15,23,42,.18); } }
</style>
