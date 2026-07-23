import { apiRequest } from './auth'

export type KnowledgeDocumentStatus = 'pending' | 'processing' | 'ready' | 'error'

export interface KnowledgeDocumentRecord {
  id: string
  title: string
  currentVersionId: string | null
  versionNumber: number
  originalName: string
  mimeType: string
  byteSize: number
  contentHash: string
  status: KnowledgeDocumentStatus
  errorMessage: string | null
  parserVersion: string
  chunkerVersion: string
  embeddingModel: string
  embeddingDimensions: number
  pageCount: number
  chunkCount: number
  createdAt: string
  updatedAt: string
}

export interface KnowledgeDocumentVersionRecord {
  id: string
  versionNumber: number
  originalName: string
  mimeType: string
  byteSize: number
  contentHash: string
  status: KnowledgeDocumentStatus
  errorMessage: string | null
  parserVersion: string
  chunkerVersion: string
  embeddingModel: string
  embeddingDimensions: number
  pageCount: number
  chunkCount: number
  createdAt: string
  updatedAt: string
}

export interface KnowledgeDocumentDetail extends KnowledgeDocumentRecord {
  versions: KnowledgeDocumentVersionRecord[]
}

export interface KnowledgeSearchResult {
  chunkId: string
  documentId: string
  versionId: string
  versionNumber: number
  documentVersionId: string
  title: string
  content: string
  score: number
  chunkIndex: number
  pageStart: number | null
  pageEnd: number | null
  sectionTitle: string | null
  vectorScore: number | null
  keywordScore: number | null
  rrfScore: number
  rerankScore: number | null
  debug?: {
    vectorScore: number | null
    keywordScore: number | null
    vectorRank: number | null
    keywordRank: number | null
    rrfScore: number
  }
}

export interface KnowledgeSearchResponse {
  results: KnowledgeSearchResult[]
  degradedMode: boolean
  diagnostics?: {
    vectorCandidateCount: number
    keywordCandidateCount: number
    fusedCandidateCount: number
    rerankCandidateCount: number
    rejectedByThresholdCount: number
    returnedResultCount: number
    thresholdMode: 'none' | 'rerank' | 'fallback'
    degradedReasons: Array<'vector_unavailable' | 'keyword_unavailable' | 'rerank_unavailable'>
  }
}

export async function listKnowledgeDocuments(): Promise<KnowledgeDocumentRecord[]> {
  return apiRequest<KnowledgeDocumentRecord[]>('/knowledge/documents')
}

export async function uploadKnowledgeDocument(file: File): Promise<KnowledgeDocumentRecord> {
  const formData = new FormData()
  formData.append('file', file)

  return apiRequest<KnowledgeDocumentRecord>('/knowledge/documents', {
    method: 'POST',
    body: formData
  })
}

export async function uploadKnowledgeDocumentVersion(
  documentId: string,
  file: File
): Promise<KnowledgeDocumentRecord> {
  const formData = new FormData()
  formData.append('file', file)

  return apiRequest<KnowledgeDocumentRecord>(
    `/knowledge/documents/${encodeURIComponent(documentId)}/versions`,
    { method: 'POST', body: formData }
  )
}

export async function getKnowledgeDocument(documentId: string): Promise<KnowledgeDocumentDetail> {
  return apiRequest<KnowledgeDocumentDetail>(
    `/knowledge/documents/${encodeURIComponent(documentId)}`
  )
}

export async function activateKnowledgeDocumentVersion(
  documentId: string,
  versionId: string
): Promise<{ success: true; currentVersionId: string }> {
  return apiRequest<{ success: true; currentVersionId: string }>(
    `/knowledge/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}/activate`,
    { method: 'POST' }
  )
}

export async function deleteFailedKnowledgeDocumentVersion(
  documentId: string,
  versionId: string
): Promise<{ success: true; documentDeleted: boolean }> {
  return apiRequest<{ success: true; documentDeleted: boolean }>(
    `/knowledge/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}`,
    { method: 'DELETE' }
  )
}

export async function deleteKnowledgeDocument(documentId: string): Promise<{ success: true }> {
  return apiRequest<{ success: true }>(`/knowledge/documents/${encodeURIComponent(documentId)}`, {
    method: 'DELETE'
  })
}

export async function searchKnowledge(
  query: string,
  topK = 5,
  debug = false
): Promise<KnowledgeSearchResponse> {
  return apiRequest<KnowledgeSearchResponse>('/knowledge/search', {
    method: 'POST',
    body: JSON.stringify({ query, topK, debug })
  })
}
