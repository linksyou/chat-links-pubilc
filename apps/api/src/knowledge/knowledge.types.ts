export type KnowledgeDocumentStatusResponse = 'pending' | 'processing' | 'ready' | 'error';

export type KnowledgeDocumentResponse = {
  id: string;
  title: string;
  currentVersionId: string | null;
  versionNumber: number;
  originalName: string;
  mimeType: string;
  byteSize: number;
  contentHash: string;
  status: KnowledgeDocumentStatusResponse;
  errorMessage: string | null;
  parserVersion: string;
  chunkerVersion: string;
  embeddingModel: string;
  embeddingDimensions: number;
  pageCount: number;
  chunkCount: number;
  createdAt: Date;
  updatedAt: Date;
};

export type KnowledgeDocumentVersionResponse = {
  id: string;
  versionNumber: number;
  originalName: string;
  mimeType: string;
  byteSize: number;
  contentHash: string;
  status: KnowledgeDocumentStatusResponse;
  errorMessage: string | null;
  parserVersion: string;
  chunkerVersion: string;
  embeddingModel: string;
  embeddingDimensions: number;
  pageCount: number;
  chunkCount: number;
  createdAt: Date;
  updatedAt: Date;
};

export type KnowledgeDocumentDetailResponse = KnowledgeDocumentResponse & {
  versions: KnowledgeDocumentVersionResponse[];
};

export type KnowledgeSearchResult = {
  chunkId: string;
  documentId: string;
  versionId: string;
  versionNumber: number;
  documentVersionId: string;
  title: string;
  content: string;
  score: number;
  chunkIndex: number;
  pageStart: number | null;
  pageEnd: number | null;
  sectionTitle: string | null;
  vectorScore: number | null;
  keywordScore: number | null;
  rrfScore: number;
  rerankScore: number | null;
  debug?: {
    vectorScore: number | null;
    keywordScore: number | null;
    vectorRank: number | null;
    keywordRank: number | null;
    rrfScore: number;
  };
};

export type KnowledgeSearchResponse = {
  results: KnowledgeSearchResult[];
  degradedMode: boolean;
  diagnostics?: KnowledgeSearchDiagnostics;
};

export type KnowledgeSearchDegradedReason =
  | 'vector_unavailable'
  | 'keyword_unavailable'
  | 'rerank_unavailable';

export type KnowledgeSearchDiagnostics = {
  vectorCandidateCount: number;
  keywordCandidateCount: number;
  fusedCandidateCount: number;
  rerankCandidateCount: number;
  rejectedByThresholdCount: number;
  returnedResultCount: number;
  thresholdMode: 'none' | 'rerank' | 'fallback';
  degradedReasons: KnowledgeSearchDegradedReason[];
};

export type UploadedKnowledgeFile = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};
