<script setup lang="ts">
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  History,
  Refresh,
  Search,
  Trash,
  Upload,
  X
} from '@vicons/tabler'
import { NIcon } from 'naive-ui'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  activateKnowledgeDocumentVersion,
  deleteFailedKnowledgeDocumentVersion,
  deleteKnowledgeDocument,
  getKnowledgeDocument,
  listKnowledgeDocuments,
  searchKnowledge,
  uploadKnowledgeDocument,
  uploadKnowledgeDocumentVersion,
  type KnowledgeDocumentDetail,
  type KnowledgeDocumentRecord,
  type KnowledgeDocumentStatus,
  type KnowledgeDocumentVersionRecord,
  type KnowledgeSearchResponse
} from '../api/knowledge'

const router = useRouter()
const documents = ref<KnowledgeDocumentRecord[]>([])
const details = ref<Record<string, KnowledgeDocumentDetail>>({})
const expandedDocumentIds = ref<Set<string>>(new Set())
const isLoading = ref(false)
const isUploading = ref(false)
const busyKey = ref('')
const errorMessage = ref('')
const newDocumentInputRef = ref<HTMLInputElement | null>(null)
const newVersionInputRef = ref<HTMLInputElement | null>(null)
const versionUploadDocumentId = ref<string | null>(null)
const activationTarget = ref<{
  document: KnowledgeDocumentRecord
  version: KnowledgeDocumentVersionRecord
} | null>(null)

const debugQuery = ref('')
const debugResponse = ref<KnowledgeSearchResponse | null>(null)
const debugLatencyMs = ref<number | null>(null)
const isSearching = ref(false)
const debugError = ref('')
const copiedDocumentId = ref('')

const readyCount = computed(() => documents.value.filter((document) => document.status === 'ready').length)
const pageCount = computed(() => documents.value.reduce((sum, document) => sum + document.pageCount, 0))
const chunkCount = computed(() => documents.value.reduce((sum, document) => sum + document.chunkCount, 0))

const loadDocuments = async () => {
  isLoading.value = true
  errorMessage.value = ''
  try {
    documents.value = await listKnowledgeDocuments()
    await Promise.all(
      [...expandedDocumentIds.value].map((documentId) => loadDocumentDetail(documentId))
    )
  } catch (error) {
    errorMessage.value = toErrorMessage(error, '加载知识库失败')
  } finally {
    isLoading.value = false
  }
}

const loadDocumentDetail = async (documentId: string) => {
  const detail = await getKnowledgeDocument(documentId)
  details.value = { ...details.value, [documentId]: detail }
  syncDocumentSummary(detail)
}

const syncDocumentSummary = (detail: KnowledgeDocumentDetail) => {
  const { versions: _versions, ...summary } = detail
  const index = documents.value.findIndex((document) => document.id === detail.id)
  if (index >= 0) {
    documents.value.splice(index, 1, summary)
  } else {
    documents.value.unshift(summary)
  }
}

const toggleHistory = async (documentId: string) => {
  const next = new Set(expandedDocumentIds.value)
  if (next.has(documentId)) {
    next.delete(documentId)
    expandedDocumentIds.value = next
    return
  }

  next.add(documentId)
  expandedDocumentIds.value = next
  if (!details.value[documentId]) {
    busyKey.value = `history:${documentId}`
    try {
      await loadDocumentDetail(documentId)
    } catch (error) {
      errorMessage.value = toErrorMessage(error, '加载版本历史失败')
      next.delete(documentId)
      expandedDocumentIds.value = new Set(next)
    } finally {
      busyKey.value = ''
    }
  }
}

const handleNewDocumentChange = async (event: Event) => {
  const target = event.target
  if (!(target instanceof HTMLInputElement) || !target.files?.length) return
  await uploadNewDocuments(Array.from(target.files))
  target.value = ''
}

const handleDrop = async (event: DragEvent) => {
  event.preventDefault()
  if (event.dataTransfer?.files?.length) {
    await uploadNewDocuments(Array.from(event.dataTransfer.files))
  }
}

const uploadNewDocuments = async (files: File[]) => {
  if (files.length === 0 || isUploading.value) return
  isUploading.value = true
  errorMessage.value = ''
  try {
    for (const file of files) {
      const document = await uploadKnowledgeDocument(file)
      documents.value = [document, ...documents.value.filter((item) => item.id !== document.id)]
    }
  } catch (error) {
    errorMessage.value = toErrorMessage(error, '上传文档失败')
    await loadDocuments()
  } finally {
    isUploading.value = false
  }
}

const openVersionPicker = (documentId: string) => {
  versionUploadDocumentId.value = documentId
  newVersionInputRef.value?.click()
}

const handleNewVersionChange = async (event: Event) => {
  const target = event.target
  const documentId = versionUploadDocumentId.value
  if (!(target instanceof HTMLInputElement) || !target.files?.[0] || !documentId) return

  busyKey.value = `upload:${documentId}`
  errorMessage.value = ''
  try {
    await uploadKnowledgeDocumentVersion(documentId, target.files[0])
    await loadDocumentDetail(documentId)
    expandedDocumentIds.value = new Set(expandedDocumentIds.value).add(documentId)
  } catch (error) {
    errorMessage.value = toErrorMessage(error, '上传新版本失败')
    await loadDocumentDetail(documentId).catch(() => undefined)
    expandedDocumentIds.value = new Set(expandedDocumentIds.value).add(documentId)
  } finally {
    target.value = ''
    versionUploadDocumentId.value = null
    busyKey.value = ''
  }
}

const confirmActivation = (
  document: KnowledgeDocumentRecord,
  version: KnowledgeDocumentVersionRecord
) => {
  activationTarget.value = { document, version }
}

const activateVersion = async () => {
  const target = activationTarget.value
  if (!target) return

  busyKey.value = `activate:${target.version.id}`
  errorMessage.value = ''
  try {
    await activateKnowledgeDocumentVersion(target.document.id, target.version.id)
    await loadDocumentDetail(target.document.id)
    activationTarget.value = null
  } catch (error) {
    errorMessage.value = toErrorMessage(error, '激活历史版本失败')
  } finally {
    busyKey.value = ''
  }
}

const removeFailedVersion = async (
  document: KnowledgeDocumentRecord,
  version: KnowledgeDocumentVersionRecord
) => {
  if (!window.confirm(`删除失败的 v${version.versionNumber}？该操作不可撤销。`)) return
  busyKey.value = `delete-version:${version.id}`
  errorMessage.value = ''
  try {
    const result = await deleteFailedKnowledgeDocumentVersion(document.id, version.id)
    if (result.documentDeleted) {
      documents.value = documents.value.filter((item) => item.id !== document.id)
      const nextDetails = { ...details.value }
      delete nextDetails[document.id]
      details.value = nextDetails
    } else {
      await loadDocumentDetail(document.id)
    }
  } catch (error) {
    errorMessage.value = toErrorMessage(error, '删除失败版本失败')
  } finally {
    busyKey.value = ''
  }
}

const removeDocument = async (document: KnowledgeDocumentRecord) => {
  if (!window.confirm(`删除“${document.title}”及其全部版本？该操作不可撤销。`)) return
  busyKey.value = `delete-document:${document.id}`
  errorMessage.value = ''
  try {
    await deleteKnowledgeDocument(document.id)
    documents.value = documents.value.filter((item) => item.id !== document.id)
    const nextDetails = { ...details.value }
    delete nextDetails[document.id]
    details.value = nextDetails
  } catch (error) {
    errorMessage.value = toErrorMessage(error, '删除文档失败')
  } finally {
    busyKey.value = ''
  }
}

const runDebugSearch = async () => {
  const query = debugQuery.value.trim()
  if (!query || isSearching.value) return
  isSearching.value = true
  debugError.value = ''
  debugResponse.value = null
  const startedAt = performance.now()
  try {
    debugResponse.value = await searchKnowledge(query, 5, true)
    debugLatencyMs.value = performance.now() - startedAt
  } catch (error) {
    debugError.value = toErrorMessage(error, '检索失败')
    debugLatencyMs.value = null
  } finally {
    isSearching.value = false
  }
}

const copyDocumentId = async (documentId: string) => {
  try {
    await navigator.clipboard.writeText(documentId)
    copiedDocumentId.value = documentId
    window.setTimeout(() => {
      if (copiedDocumentId.value === documentId) copiedDocumentId.value = ''
    }, 1600)
  } catch (error) {
    debugError.value = toErrorMessage(error, '复制文档 ID 失败')
  }
}

const degradedReasonLabel = (reason: NonNullable<KnowledgeSearchResponse['diagnostics']>['degradedReasons'][number]) => {
  if (reason === 'vector_unavailable') return '向量召回不可用'
  if (reason === 'keyword_unavailable') return '关键词召回不可用'
  return 'Rerank 不可用'
}

const debugModeLabel = computed(() => {
  const response = debugResponse.value
  if (!response) return ''
  if (!response.degradedMode) return response.results.length > 0 ? '通过：Rerank' : '拒绝：低相关'
  return response.results.length > 0 ? '降级：阈值回退' : '降级：已拒绝'
})

const statusLabel = (status: KnowledgeDocumentStatus) => {
  if (status === 'ready') return '已就绪'
  if (status === 'processing') return '处理中'
  if (status === 'error') return '失败'
  return '等待处理'
}

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const formatTime = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString()
}

const formatScore = (score: number | null) => (score === null ? '-' : score.toFixed(4))

const pageLabel = (pageStart: number | null, pageEnd: number | null) => {
  if (pageStart === null) return '未标注'
  return pageEnd !== null && pageEnd !== pageStart ? `${pageStart}-${pageEnd}` : `${pageStart}`
}

const toErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback

onMounted(() => {
  void loadDocuments()
})
</script>

<template>
  <main class="knowledge-page">
    <header class="knowledge-header">
      <div>
        <p class="eyebrow">KNOWLEDGE OPERATIONS</p>
        <h1>知识库</h1>
        <p class="header-copy">管理逻辑文档、版本与检索质量。</p>
      </div>
      <button class="icon-text-btn" type="button" @click="router.push('/')">
        <n-icon :component="ArrowLeft" size="17" aria-hidden="true" />
        返回聊天
      </button>
    </header>

    <section class="summary-band" aria-label="知识库概览">
      <div><strong>{{ documents.length }}</strong><span>逻辑文档</span></div>
      <div><strong>{{ readyCount }}</strong><span>当前可用</span></div>
      <div><strong>{{ pageCount }}</strong><span>当前页数</span></div>
      <div><strong>{{ chunkCount }}</strong><span>当前 chunks</span></div>
    </section>

    <section class="upload-zone" @dragover.prevent @drop="handleDrop">
      <input
        ref="newDocumentInputRef"
        class="file-input"
        type="file"
        accept=".pdf,.txt,.md,.markdown,text/plain,text/markdown,application/pdf"
        multiple
        @change="handleNewDocumentChange"
      >
      <input
        ref="newVersionInputRef"
        class="file-input"
        type="file"
        accept=".pdf,.txt,.md,.markdown,text/plain,text/markdown,application/pdf"
        @change="handleNewVersionChange"
      >
      <div class="upload-copy">
        <n-icon :component="FileText" size="22" aria-hidden="true" />
        <div>
          <h2>添加逻辑文档</h2>
          <p>支持 PDF、TXT、Markdown，单文件最大 20 MB。</p>
        </div>
      </div>
      <button
        class="primary-btn"
        type="button"
        :disabled="isUploading"
        @click="newDocumentInputRef?.click()"
      >
        <n-icon :component="Upload" size="17" aria-hidden="true" />
        {{ isUploading ? '处理中...' : '选择文档' }}
      </button>
    </section>

    <p v-if="errorMessage" class="error-line" role="alert">{{ errorMessage }}</p>

    <section class="document-section">
      <div class="section-heading">
        <div>
          <h2>逻辑文档</h2>
          <p>当前版本参与检索，历史版本保留用于回滚。</p>
        </div>
        <button class="icon-btn" type="button" title="刷新文档" :disabled="isLoading" @click="loadDocuments">
          <n-icon :component="Refresh" size="18" aria-hidden="true" />
        </button>
      </div>

      <div v-if="isLoading && documents.length === 0" class="empty-state">正在加载知识库...</div>
      <div v-else-if="documents.length === 0" class="empty-state">
        尚无逻辑文档。上传资料后即可在聊天中启用“我的资料”。
      </div>

      <div v-else class="document-table">
        <div class="document-table-head" aria-hidden="true">
          <span>文档 / 当前版本</span><span>状态</span><span>页数</span><span>Chunks</span><span>更新时间</span><span>操作</span>
        </div>
        <article v-for="document in documents" :key="document.id" class="document-group">
          <div class="document-row">
            <div class="document-main">
              <h3>{{ document.title }}</h3>
              <p>v{{ document.versionNumber }} · {{ document.originalName }} · {{ formatBytes(document.byteSize) }}</p>
              <p v-if="document.errorMessage" class="document-error">{{ document.errorMessage }}</p>
            </div>
            <div class="row-stat row-status" data-label="状态">
              <span class="status-badge" :class="`status-badge--${document.status}`">
                {{ statusLabel(document.status) }}
              </span>
            </div>
            <span class="row-stat metric-cell" data-label="页数">{{ document.pageCount }}</span>
            <span class="row-stat metric-cell" data-label="Chunks">{{ document.chunkCount }}</span>
            <time class="row-stat time-cell" data-label="更新时间">{{ formatTime(document.updatedAt) }}</time>
            <div class="row-actions">
              <button
                class="icon-btn"
                type="button"
                title="上传新版本"
                :disabled="busyKey === `upload:${document.id}`"
                @click="openVersionPicker(document.id)"
              >
                <n-icon :component="Upload" size="17" aria-hidden="true" />
              </button>
              <button
                class="icon-btn"
                type="button"
                title="查看版本历史"
                :disabled="busyKey === `history:${document.id}`"
                @click="toggleHistory(document.id)"
              >
                <n-icon :component="expandedDocumentIds.has(document.id) ? ChevronUp : ChevronDown" size="18" aria-hidden="true" />
              </button>
              <button
                class="icon-btn danger"
                type="button"
                title="删除逻辑文档"
                :disabled="busyKey === `delete-document:${document.id}`"
                @click="removeDocument(document)"
              >
                <n-icon :component="Trash" size="17" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div v-if="expandedDocumentIds.has(document.id)" class="version-panel">
            <div class="version-panel-title">
              <n-icon :component="History" size="16" aria-hidden="true" />
              版本历史
            </div>
            <div v-if="!details[document.id]" class="version-loading">正在加载...</div>
            <div v-else class="version-list">
              <div
                v-for="version in details[document.id].versions"
                :key="version.id"
                class="version-row"
                :class="{ 'version-row--current': version.id === document.currentVersionId }"
              >
                <div class="version-name">
                  <strong>v{{ version.versionNumber }}</strong>
                  <span v-if="version.id === document.currentVersionId" class="current-label">当前</span>
                  <span>{{ version.originalName }}</span>
                </div>
                <span class="status-badge version-status" :class="`status-badge--${version.status}`">{{ statusLabel(version.status) }}</span>
                <span class="version-pages">{{ version.pageCount }} 页</span>
                <span class="version-chunks">{{ version.chunkCount }} chunks</span>
                <time class="version-time">{{ formatTime(version.createdAt) }}</time>
                <div class="version-actions">
                  <button
                    v-if="version.status === 'ready' && version.id !== document.currentVersionId"
                    class="small-btn"
                    type="button"
                    @click="confirmActivation(document, version)"
                  >
                    <n-icon :component="Check" size="15" aria-hidden="true" />
                    激活
                  </button>
                  <button
                    v-if="version.status === 'error'"
                    class="small-btn danger"
                    type="button"
                    :disabled="busyKey === `delete-version:${version.id}`"
                    @click="removeFailedVersion(document, version)"
                  >
                    <n-icon :component="Trash" size="15" aria-hidden="true" />
                    删除
                  </button>
                </div>
                <p v-if="version.errorMessage" class="version-error">{{ version.errorMessage }}</p>
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>

    <section class="debug-section">
      <div class="section-heading">
        <div>
          <p class="eyebrow">RETRIEVAL DEBUG</p>
          <h2>检索调试</h2>
        </div>
        <span v-if="debugResponse" class="mode-pill" :class="{ degraded: debugResponse.degradedMode }">
          {{ debugModeLabel }}
        </span>
      </div>

      <form class="debug-form" @submit.prevent="runDebugSearch">
        <label for="debug-query">问题</label>
        <div class="debug-input-row">
          <input
            id="debug-query"
            v-model="debugQuery"
            type="text"
            placeholder="输入需要验证的检索问题"
            autocomplete="off"
          >
          <button class="primary-btn" type="submit" :disabled="isSearching || !debugQuery.trim()">
            <n-icon :component="Search" size="17" aria-hidden="true" />
            {{ isSearching ? '检索中...' : '检索 Top 5' }}
          </button>
        </div>
      </form>

      <p v-if="debugError" class="error-line" role="alert">{{ debugError }}</p>
      <div v-if="debugResponse" class="debug-results">
        <div class="result-summary">
          <span>{{ debugResponse.results.length }} 条最终结果</span>
          <span v-if="debugLatencyMs !== null">{{ debugLatencyMs.toFixed(0) }} ms</span>
          <span>{{ debugResponse.diagnostics?.thresholdMode ?? 'none' }} threshold</span>
        </div>
        <div v-if="debugResponse.diagnostics" class="pipeline-summary">
          <div>
            <strong>{{ debugResponse.diagnostics.vectorCandidateCount }}</strong>
            <span>向量候选</span>
          </div>
          <div>
            <strong>{{ debugResponse.diagnostics.keywordCandidateCount }}</strong>
            <span>关键词候选</span>
          </div>
          <div>
            <strong>{{ debugResponse.diagnostics.fusedCandidateCount }}</strong>
            <span>RRF 融合</span>
          </div>
          <div>
            <strong>{{ debugResponse.diagnostics.rejectedByThresholdCount }}</strong>
            <span>阈值拒绝</span>
          </div>
        </div>
        <div
          v-if="debugResponse.diagnostics?.degradedReasons.length"
          class="degraded-reasons"
          role="status"
        >
          <alert-triangle aria-hidden="true" />
          <span>{{ debugResponse.diagnostics.degradedReasons.map(degradedReasonLabel).join(' · ') }}</span>
        </div>
        <div v-if="debugResponse.results.length === 0" class="empty-state">
          {{ debugResponse.diagnostics?.rejectedByThresholdCount
            ? '候选已被相关性阈值拒绝。'
            : '当前知识库没有召回候选。' }}
        </div>
        <article v-for="(result, index) in debugResponse.results" :key="result.chunkId" class="result-item">
          <div class="result-heading">
            <div>
              <span class="result-rank">#{{ index + 1 }}</span>
              <strong>{{ result.title }}</strong>
              <span>v{{ result.versionNumber }} · 第 {{ pageLabel(result.pageStart, result.pageEnd) }} 页</span>
            </div>
            <div class="result-identity">
              <code>{{ result.documentId }}</code>
              <button
                class="copy-id-btn"
                type="button"
                :title="copiedDocumentId === result.documentId ? '已复制' : '复制文档 ID'"
                @click="copyDocumentId(result.documentId)"
              >
                <n-icon :component="copiedDocumentId === result.documentId ? Check : Copy" size="14" aria-hidden="true" />
              </button>
              <span>chunk {{ result.chunkIndex }}</span>
            </div>
          </div>
          <div class="score-grid">
            <span><small>vectorScore</small>{{ formatScore(result.vectorScore) }}</span>
            <span><small>keywordScore</small>{{ formatScore(result.keywordScore) }}</span>
            <span><small>rrfScore</small>{{ formatScore(result.rrfScore) }}</span>
            <span><small>rerankScore</small>{{ formatScore(result.rerankScore) }}</span>
          </div>
          <p class="result-content">{{ result.content }}</p>
        </article>
      </div>
    </section>

    <div v-if="activationTarget" class="modal-backdrop" @click.self="activationTarget = null">
      <section class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="activation-title">
        <button class="dialog-close" type="button" title="关闭" @click="activationTarget = null">
          <n-icon :component="X" size="18" aria-hidden="true" />
        </button>
        <n-icon :component="AlertTriangle" size="24" class="dialog-icon" aria-hidden="true" />
        <h2 id="activation-title">激活历史版本？</h2>
        <p>
          “{{ activationTarget.document.title }}”将从 v{{ activationTarget.document.versionNumber }}
          切换到 v{{ activationTarget.version.versionNumber }}。后续检索只使用该版本。
        </p>
        <div class="dialog-actions">
          <button class="secondary-btn" type="button" @click="activationTarget = null">取消</button>
          <button
            class="primary-btn"
            type="button"
            :disabled="busyKey === `activate:${activationTarget.version.id}`"
            @click="activateVersion"
          >
            确认激活
          </button>
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.knowledge-page {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior-y: contain;
  scrollbar-gutter: stable;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
  background: var(--n-color);
  color: var(--n-text-color);
  padding: calc(28px + env(safe-area-inset-top)) clamp(18px, 4vw, 52px) calc(64px + env(safe-area-inset-bottom));
}

.knowledge-page > :not(.modal-backdrop) {
  width: min(100%, 1440px);
  margin-inline: auto;
}

.knowledge-header,
.section-heading,
.upload-zone,
.upload-copy,
.row-actions,
.version-panel-title,
.version-actions,
.debug-input-row,
.result-heading,
.dialog-actions {
  display: flex;
  align-items: center;
}

.knowledge-header,
.section-heading,
.upload-zone,
.result-heading {
  justify-content: space-between;
}

.knowledge-header { gap: 24px; margin-bottom: 22px; }
.knowledge-header h1 { margin: 0; font-size: 30px; line-height: 1.2; letter-spacing: 0; }
.header-copy { margin: 7px 0 0; color: var(--n-text-color-3); }
.eyebrow { margin: 0 0 5px; color: #2563eb; font-size: 11px; font-weight: 800; letter-spacing: 0; }

.summary-band {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-bottom: 16px;
  border: 1px solid rgba(15, 23, 42, 0.1);
  border-radius: 8px;
  overflow: hidden;
}

.summary-band > div { display: flex; flex-direction: column; gap: 3px; padding: 15px 18px; background: rgba(15, 23, 42, 0.025); }
.summary-band > div + div { border-left: 1px solid rgba(15, 23, 42, 0.1); }
.summary-band strong { font-size: 23px; }
.summary-band span { color: var(--n-text-color-3); font-size: 12px; }

.upload-zone {
  gap: 18px;
  padding: 18px;
  border: 1px dashed rgba(37, 99, 235, 0.45);
  border-radius: 8px;
  background: rgba(37, 99, 235, 0.035);
  margin-bottom: 18px;
}

.upload-copy { gap: 12px; }
.upload-copy h2, .section-heading h2, .debug-section h2 { margin: 0; font-size: 17px; letter-spacing: 0; }
.upload-copy p, .section-heading p { margin: 4px 0 0; color: var(--n-text-color-3); font-size: 13px; }
.file-input { display: none; }

button { font: inherit; }
.primary-btn, .secondary-btn, .icon-text-btn, .small-btn, .icon-btn {
  border: 1px solid rgba(15, 23, 42, 0.12);
  border-radius: 7px;
  cursor: pointer;
}
.primary-btn, .secondary-btn, .icon-text-btn, .small-btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 36px; padding: 0 13px; font-weight: 700; }
.primary-btn { color: #fff; background: #111827; border-color: #111827; }
.secondary-btn, .icon-text-btn, .small-btn, .icon-btn { color: var(--n-text-color); background: transparent; }
.icon-btn { display: inline-grid; place-items: center; width: 34px; height: 34px; padding: 0; }
.small-btn { min-height: 30px; padding: 0 10px; font-size: 12px; }
.danger { color: #c2413b; }
button:disabled { opacity: 0.48; cursor: default; }
button:focus-visible, input:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }

.error-line { margin: 0 0 14px; color: #c2413b; font-size: 13px; }
.document-section, .debug-section { display: flex; flex-direction: column; gap: 12px; }
.section-heading { gap: 16px; }
.document-table { border: 1px solid rgba(15, 23, 42, 0.1); border-radius: 8px; overflow: hidden; }
.document-table-head, .document-row {
  display: grid;
  grid-template-columns: minmax(240px, 1.6fr) 90px 64px 72px 150px 120px;
  align-items: center;
  gap: 12px;
}
.document-table-head { padding: 9px 14px; background: rgba(15, 23, 42, 0.045); color: var(--n-text-color-3); font-size: 11px; font-weight: 700; }
.document-group + .document-group { border-top: 1px solid rgba(15, 23, 42, 0.08); }
.document-row { min-height: 76px; padding: 12px 14px; }
.document-main { min-width: 0; }
.document-main h3 { margin: 0 0 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; }
.document-main p { margin: 0; color: var(--n-text-color-3); font-size: 12px; overflow-wrap: anywhere; }
.document-main .document-error, .version-error { color: #c2413b; }
.row-stat { min-width: 0; }
.metric-cell, .time-cell { color: var(--n-text-color-2); font-size: 12px; }
.time-cell { white-space: nowrap; }
.row-actions { justify-content: flex-end; gap: 5px; }

.status-badge { width: fit-content; padding: 3px 8px; border-radius: 999px; background: rgba(100, 116, 139, 0.12); color: #526071; font-size: 11px; font-weight: 800; white-space: nowrap; }
.status-badge--ready { background: rgba(21, 128, 61, 0.11); color: #15803d; }
.status-badge--processing, .status-badge--pending { background: rgba(37, 99, 235, 0.11); color: #1d4ed8; }
.status-badge--error { background: rgba(194, 65, 59, 0.1); color: #c2413b; }

.version-panel { padding: 0 14px 14px 28px; }
.version-panel-title { gap: 7px; padding: 9px 0; color: var(--n-text-color-3); font-size: 12px; font-weight: 700; border-top: 1px solid rgba(15, 23, 42, 0.07); }
.version-list { border-left: 2px solid rgba(37, 99, 235, 0.18); }
.version-row {
  display: grid;
  grid-template-columns: minmax(210px, 1.5fr) 84px 66px 90px 150px 96px;
  align-items: center;
  gap: 10px;
  min-height: 50px;
  padding: 8px 10px 8px 14px;
  color: var(--n-text-color-2);
  font-size: 12px;
}
.version-row + .version-row { border-top: 1px solid rgba(15, 23, 42, 0.06); }
.version-row--current { background: rgba(37, 99, 235, 0.045); }
.version-name { display: flex; align-items: center; gap: 7px; min-width: 0; }
.version-name > span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.current-label { padding: 2px 5px; color: #1d4ed8; background: rgba(37, 99, 235, 0.1); border-radius: 4px; font-size: 10px; font-weight: 800; }
.version-actions { justify-content: flex-end; }
.version-error { grid-column: 1 / -1; margin: -2px 0 4px; }
.version-loading { padding: 12px; color: var(--n-text-color-3); font-size: 12px; }

.empty-state { padding: 22px; border: 1px solid rgba(15, 23, 42, 0.1); border-radius: 8px; color: var(--n-text-color-3); line-height: 1.6; }
.debug-section { margin-top: 34px; padding-top: 24px; border-top: 1px solid rgba(15, 23, 42, 0.12); }
.mode-pill { padding: 5px 9px; border-radius: 5px; color: #15803d; background: rgba(21, 128, 61, 0.1); font-size: 11px; font-weight: 800; }
.mode-pill.degraded { color: #a16207; background: rgba(161, 98, 7, 0.1); }
.debug-form { display: flex; flex-direction: column; gap: 7px; }
.debug-form label { font-size: 12px; font-weight: 700; }
.debug-input-row { gap: 8px; }
.debug-input-row input { flex: 1; min-width: 0; height: 40px; padding: 0 12px; color: var(--n-text-color); background: transparent; border: 1px solid rgba(15, 23, 42, 0.16); border-radius: 7px; outline: none; font: inherit; }
.debug-input-row input:focus { border-color: #2563eb; box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.1); }
.debug-results { display: flex; flex-direction: column; gap: 8px; }
.result-summary { display: flex; flex-wrap: wrap; gap: 16px; color: var(--n-text-color-3); font-size: 12px; }
.pipeline-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-block: 1px solid rgba(15, 23, 42, 0.09); }
.pipeline-summary > div { display: flex; align-items: baseline; gap: 7px; min-width: 0; padding: 10px 12px; }
.pipeline-summary > div + div { border-left: 1px solid rgba(15, 23, 42, 0.09); }
.pipeline-summary strong { font-size: 16px; font-variant-numeric: tabular-nums; }
.pipeline-summary span { color: var(--n-text-color-3); font-size: 11px; }
.degraded-reasons { display: flex; align-items: center; gap: 7px; color: #a16207; font-size: 12px; }
.degraded-reasons svg { width: 15px; height: 15px; }
.result-item { padding: 14px; border: 1px solid rgba(15, 23, 42, 0.1); border-radius: 7px; }
.result-heading { gap: 12px; color: var(--n-text-color-3); font-size: 12px; }
.result-heading > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 7px; }
.result-heading strong { color: var(--n-text-color); font-size: 14px; }
.result-rank { color: #2563eb; font-weight: 800; }
.result-identity { display: flex; align-items: center; gap: 6px; min-width: 0; }
.result-identity code { max-width: 190px; overflow: hidden; color: var(--n-text-color-3); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.copy-id-btn { display: inline-grid; flex: 0 0 auto; place-items: center; width: 24px; height: 24px; padding: 0; color: var(--n-text-color-3); background: transparent; border: 0; border-radius: 4px; cursor: pointer; }
.copy-id-btn:hover { color: #2563eb; background: rgba(37, 99, 235, 0.08); }
.score-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 1px; margin: 12px 0; background: rgba(15, 23, 42, 0.08); border: 1px solid rgba(15, 23, 42, 0.08); border-radius: 6px; overflow: hidden; }
.score-grid span { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; background: var(--n-color); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
.score-grid small { color: var(--n-text-color-3); font-family: inherit; font-size: 10px; }
.result-content { margin: 0; color: var(--n-text-color-2); font-size: 13px; line-height: 1.65; white-space: pre-wrap; }

.modal-backdrop { position: fixed; inset: 0; z-index: 50; display: grid; place-items: safe center; overflow-y: auto; padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); background: rgba(3, 7, 18, 0.48); }
.confirm-dialog { position: relative; width: min(430px, 100%); max-height: calc(100dvh - 32px); overflow-y: auto; padding: 24px; border-radius: 8px; background: var(--n-color); box-shadow: 0 22px 60px rgba(3, 7, 18, 0.25); }
.confirm-dialog h2 { margin: 10px 0 8px; font-size: 18px; }
.confirm-dialog p { margin: 0; color: var(--n-text-color-2); line-height: 1.65; }
.dialog-icon { color: #a16207; }
.dialog-close { position: absolute; top: 12px; right: 12px; display: grid; place-items: center; width: 32px; height: 32px; padding: 0; color: var(--n-text-color-3); background: transparent; border: 0; cursor: pointer; }
.dialog-actions { justify-content: flex-end; gap: 8px; margin-top: 20px; }

html[data-theme='dark'] .summary-band,
html[data-theme='dark'] .document-table,
html[data-theme='dark'] .empty-state,
html[data-theme='dark'] .result-item,
html[data-theme='dark'] .debug-input-row input { border-color: rgba(255, 255, 255, 0.1); }
html[data-theme='dark'] .pipeline-summary { border-color: rgba(255, 255, 255, 0.09); }
html[data-theme='dark'] .pipeline-summary > div + div { border-color: rgba(255, 255, 255, 0.09); }
html[data-theme='dark'] .summary-band > div,
html[data-theme='dark'] .document-table-head { background: rgba(255, 255, 255, 0.035); }
html[data-theme='dark'] .summary-band > div + div,
html[data-theme='dark'] .document-group + .document-group,
html[data-theme='dark'] .version-panel-title,
html[data-theme='dark'] .version-row + .version-row { border-color: rgba(255, 255, 255, 0.08); }
html[data-theme='dark'] .primary-btn { color: #111827; background: #f8fafc; border-color: #f8fafc; }

@media (max-width: 980px) {
  .document-table-head { display: none; }
  .document-row { grid-template-columns: minmax(0, 1fr) auto auto auto; }
  .document-main { grid-column: 1 / -1; }
  .row-stat { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
  .row-stat::before { content: attr(data-label); color: var(--n-text-color-3); font-size: 10px; font-weight: 700; }
  .time-cell { display: none; }
  .row-actions { grid-column: 4; }
  .version-row { grid-template-columns: minmax(180px, 1fr) auto auto minmax(72px, auto); }
  .version-time { display: none; }
}

@media (max-width: 680px) {
  .knowledge-page { padding: calc(20px + env(safe-area-inset-top)) max(14px, env(safe-area-inset-right)) calc(44px + env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left)); scrollbar-gutter: auto; }
  .knowledge-header, .upload-zone { align-items: stretch; flex-direction: column; }
  .knowledge-header { gap: 16px; }
  .knowledge-header h1 { font-size: 27px; }
  .icon-text-btn { align-self: flex-start; }
  .upload-zone > .primary-btn { width: 100%; }
  .summary-band { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .summary-band > div:nth-child(3) { border-left: 0; border-top: 1px solid rgba(15, 23, 42, 0.1); }
  .summary-band > div:nth-child(4) { border-top: 1px solid rgba(15, 23, 42, 0.1); }
  .document-row { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 10px; }
  .document-main { padding-bottom: 2px; }
  .row-actions { grid-column: 1 / -1; justify-content: flex-start; padding-top: 10px; border-top: 1px solid rgba(15, 23, 42, 0.07); }
  .version-panel { padding-left: 14px; }
  .version-row { grid-template-columns: 1fr auto; }
  .version-pages, .version-chunks, .version-time { display: none; }
  .version-actions { grid-column: 1 / -1; justify-content: flex-start; }
  .debug-input-row { align-items: stretch; flex-direction: column; }
  .debug-input-row .primary-btn { width: 100%; }
  .score-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pipeline-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pipeline-summary > div:nth-child(3) { border-left: 0; border-top: 1px solid rgba(15, 23, 42, 0.09); }
  .pipeline-summary > div:nth-child(4) { border-top: 1px solid rgba(15, 23, 42, 0.09); }
  .result-heading { align-items: flex-start; flex-direction: column; }
  .result-heading, .result-identity { width: 100%; }
  .result-identity code { flex: 1; max-width: none; }
}

@media (max-width: 420px) {
  .summary-band > div { padding: 13px 14px; }
  .summary-band strong { font-size: 20px; }
  .document-row { padding: 12px; }
  .version-panel { padding-right: 12px; padding-left: 12px; }
  .pipeline-summary > div { align-items: flex-start; flex-direction: column; gap: 2px; }
  .dialog-actions { align-items: stretch; flex-direction: column-reverse; }
  .dialog-actions .primary-btn, .dialog-actions .secondary-btn { width: 100%; }
}
</style>
