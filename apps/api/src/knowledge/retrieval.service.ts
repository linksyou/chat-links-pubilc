import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmbeddingService } from './embedding.service';
import { KeywordTextService } from './keyword-text.service';
import {
  KnowledgeSearchDegradedReason,
  KnowledgeSearchDiagnostics,
  KnowledgeSearchResponse,
  KnowledgeSearchResult,
} from './knowledge.types';
import { RerankResult, RerankService } from './rerank.service';

const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 5;
const RERANK_CANDIDATE_LIMIT = 20;
const VECTOR_CANDIDATE_LIMIT = 30;
const KEYWORD_CANDIDATE_LIMIT = 30;
const DEFAULT_RRF_K = 60;
const DEFAULT_MIN_RERANK_SCORE = 0.2;
const DEFAULT_MIN_VECTOR_SCORE = 0.35;
const DEFAULT_MIN_KEYWORD_SCORE = 0.05;

type RetrievalCandidateFields = {
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  versionNumber: number;
  title: string;
  content: string;
  chunkIndex: number;
  pageStart: number | null;
  pageEnd: number | null;
  sectionTitle: string | null;
};

export type RetrievalCandidate = RetrievalCandidateFields & {
  score: number;
};

export type FusedRetrievalCandidate = RetrievalCandidateFields & {
  vectorScore?: number;
  keywordScore?: number;
  vectorRank?: number;
  keywordRank?: number;
  rrfScore: number;
};

export type RerankedRetrievalCandidate = FusedRetrievalCandidate & {
  rerankScore: number;
};

type VectorCandidateRow = RetrievalCandidateFields & {
  vectorScore: number;
};

type KeywordCandidateRow = RetrievalCandidateFields & {
  keywordScore: number;
};

type RetrievalRouteResult<Row> = {
  rows: Row[];
  error: unknown | null;
};

export function reciprocalRankFusion(
  vectorCandidates: RetrievalCandidate[],
  keywordCandidates: RetrievalCandidate[],
  k = DEFAULT_RRF_K,
): FusedRetrievalCandidate[] {
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError('RRF k must be greater than zero');
  }

  const fusedByChunkId = new Map<string, FusedRetrievalCandidate>();

  for (const [index, candidate] of vectorCandidates.entries()) {
    const fused = fusedByChunkId.get(candidate.chunkId) ?? createFusedCandidate(candidate);
    if (fused.vectorRank === undefined) {
      fused.vectorScore = candidate.score;
      fused.vectorRank = index + 1;
      fused.rrfScore += 1 / (k + fused.vectorRank);
    }
    fusedByChunkId.set(candidate.chunkId, fused);
  }

  for (const [index, candidate] of keywordCandidates.entries()) {
    const fused = fusedByChunkId.get(candidate.chunkId) ?? createFusedCandidate(candidate);
    if (fused.keywordRank === undefined) {
      fused.keywordScore = candidate.score;
      fused.keywordRank = index + 1;
      fused.rrfScore += 1 / (k + fused.keywordRank);
    }
    fusedByChunkId.set(candidate.chunkId, fused);
  }

  return [...fusedByChunkId.values()].sort(
    (left, right) => right.rrfScore - left.rrfScore || left.chunkId.localeCompare(right.chunkId),
  );
}

function createFusedCandidate(candidate: RetrievalCandidate): FusedRetrievalCandidate {
  const { score: _score, ...fields } = candidate;
  return { ...fields, rrfScore: 0 };
}

export function mapRerankResults(
  candidates: FusedRetrievalCandidate[],
  rerankResults: RerankResult[],
): RerankedRetrievalCandidate[] {
  const seenIndexes = new Set<number>();
  return [...rerankResults]
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map((result) => {
      if (result.index >= candidates.length || seenIndexes.has(result.index)) {
        throw new RangeError(`Invalid rerank index: ${result.index}`);
      }
      seenIndexes.add(result.index);
      return { ...candidates[result.index], rerankScore: result.score };
    });
}

@Injectable()
export class RetrievalService {
  private readonly logger = new Logger(RetrievalService.name);
  private readonly defaultTopK: number;
  private readonly minRerankScore: number;
  private readonly minVectorScore: number;
  private readonly minKeywordScore: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddingService: EmbeddingService,
    private readonly keywordTextService: KeywordTextService,
    private readonly rerankService: RerankService,
    configService: ConfigService,
  ) {
    this.defaultTopK = this.resolvePositiveInteger(configService.get<string>('RAG_TOP_K'), DEFAULT_TOP_K);
    this.minRerankScore = this.resolveScore(
      configService.get<string>('RAG_MIN_RERANK_SCORE'),
      DEFAULT_MIN_RERANK_SCORE,
    );
    this.minVectorScore = this.resolveRange(
      configService.get<string>('RAG_MIN_VECTOR_SCORE'),
      DEFAULT_MIN_VECTOR_SCORE,
      -1,
      1,
    );
    this.minKeywordScore = this.resolveRange(
      configService.get<string>('RAG_MIN_KEYWORD_SCORE'),
      DEFAULT_MIN_KEYWORD_SCORE,
      0,
      Number.POSITIVE_INFINITY,
    );
  }

  async search(
    userId: string,
    query: string,
    topK = this.defaultTopK,
    signal?: AbortSignal,
    debug = false,
  ): Promise<KnowledgeSearchResponse> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) {
      return { results: [], degradedMode: false };
    }

    const keywordQuery = this.toTsQuery(this.keywordTextService.create(normalizedQuery));
    const [vectorRoute, keywordRoute] = await Promise.all([
      this.captureRoute(async () => {
        const queryEmbedding = await this.embeddingService.embedQuery(normalizedQuery, signal);
        return this.searchVectorCandidates(userId, this.toVectorLiteral(queryEmbedding));
      }),
      keywordQuery
        ? this.captureRoute(() => this.searchKeywordCandidates(userId, keywordQuery))
        : Promise.resolve({ rows: [], error: null } as RetrievalRouteResult<KeywordCandidateRow>),
    ]);
    const degradedReasons: KnowledgeSearchDegradedReason[] = [];
    if (vectorRoute.error) {
      degradedReasons.push('vector_unavailable');
      this.logRouteFailure('Vector retrieval', vectorRoute.error);
    }
    if (keywordRoute.error) {
      degradedReasons.push('keyword_unavailable');
      this.logRouteFailure('Keyword retrieval', keywordRoute.error);
    }
    const vectorRows = vectorRoute.rows;
    const keywordRows = keywordRoute.rows;

    const fused = reciprocalRankFusion(
      vectorRows.map(({ vectorScore, ...row }) => ({ ...row, score: Number(vectorScore) })),
      keywordRows.map(({ keywordScore, ...row }) => ({ ...row, score: Number(keywordScore) })),
    );
    if (fused.length === 0) {
      return this.createResponse([], debug, degradedReasons, {
        vectorCandidateCount: vectorRows.length,
        keywordCandidateCount: keywordRows.length,
        fusedCandidateCount: 0,
        rerankCandidateCount: 0,
        rejectedByThresholdCount: 0,
        thresholdMode: 'none',
      });
    }

    const resultLimit = Math.max(1, Math.min(topK, MAX_TOP_K));
    const rerankCandidates = fused.slice(0, RERANK_CANDIDATE_LIMIT);
    try {
      const rerankResults = await this.rerankService.rerank(
        normalizedQuery,
        rerankCandidates.map((candidate) => candidate.content),
        signal,
      );
      const acceptedCandidates = mapRerankResults(rerankCandidates, rerankResults)
        .filter((candidate) => candidate.rerankScore >= this.minRerankScore);
      const results = acceptedCandidates
        .slice(0, resultLimit)
        .map((candidate) => this.toSearchResult(candidate, debug, candidate.rerankScore));
      return this.createResponse(results, debug, degradedReasons, {
        vectorCandidateCount: vectorRows.length,
        keywordCandidateCount: keywordRows.length,
        fusedCandidateCount: fused.length,
        rerankCandidateCount: rerankCandidates.length,
        rejectedByThresholdCount: rerankCandidates.length - acceptedCandidates.length,
        thresholdMode: 'rerank',
      });
    } catch (error) {
      this.logger.warn(
        `Rerank unavailable; using RRF fallback: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      degradedReasons.push('rerank_unavailable');
      const acceptedCandidates = rerankCandidates
        .filter((candidate) => this.passesFallbackThreshold(candidate));
      const results = acceptedCandidates
        .slice(0, resultLimit)
        .map((candidate) => this.toSearchResult(candidate, debug, null));
      return this.createResponse(results, debug, degradedReasons, {
        vectorCandidateCount: vectorRows.length,
        keywordCandidateCount: keywordRows.length,
        fusedCandidateCount: fused.length,
        rerankCandidateCount: rerankCandidates.length,
        rejectedByThresholdCount: rerankCandidates.length - acceptedCandidates.length,
        thresholdMode: 'fallback',
      });
    }
  }

  private searchVectorCandidates(userId: string, queryVector: string) {
    return this.prisma.$queryRaw<VectorCandidateRow[]>(Prisma.sql`
      WITH hnsw_settings AS MATERIALIZED (
        SELECT set_config('hnsw.iterative_scan', 'strict_order', true)
      )
      SELECT
        candidate."id" AS "chunkId",
        document."id" AS "documentId",
        version."id" AS "documentVersionId",
        version."versionNumber",
        document."title",
        candidate."content",
        candidate."chunkIndex",
        candidate."pageStart",
        candidate."pageEnd",
        candidate."sectionTitle",
        candidate."vectorScore"
      FROM hnsw_settings
      CROSS JOIN "KnowledgeDocument" AS document
      INNER JOIN "KnowledgeDocumentVersion" AS version
        ON version."documentId" = document."id"
        AND document."currentVersionId" = version."id"
      CROSS JOIN LATERAL (
        SELECT
          chunk."id",
          chunk."content",
          chunk."chunkIndex",
          chunk."pageStart",
          chunk."pageEnd",
          chunk."sectionTitle",
          1 - (chunk."embedding" <=> ${queryVector}::vector) AS "vectorScore",
          chunk."embedding" <=> ${queryVector}::vector AS "vectorDistance"
        FROM "KnowledgeChunk" AS chunk
        WHERE chunk."documentVersionId" = version."id"
          AND chunk."embedding" IS NOT NULL
        ORDER BY chunk."embedding" <=> ${queryVector}::vector
        LIMIT ${VECTOR_CANDIDATE_LIMIT}
      ) AS candidate
      WHERE document."userId" = ${userId}
        AND version."status" = 'READY'::"KnowledgeDocumentVersionStatus"
      ORDER BY candidate."vectorDistance"
      LIMIT ${VECTOR_CANDIDATE_LIMIT}
    `);
  }

  private async captureRoute<Row>(operation: () => Promise<Row[]>): Promise<RetrievalRouteResult<Row>> {
    try {
      return { rows: await operation(), error: null };
    } catch (error) {
      return { rows: [], error };
    }
  }

  private logRouteFailure(route: string, error: unknown) {
    this.logger.warn(`${route} unavailable: ${error instanceof Error ? error.message : 'unknown error'}`);
  }

  private passesFallbackThreshold(candidate: FusedRetrievalCandidate) {
    return (
      (candidate.vectorScore !== undefined && candidate.vectorScore >= this.minVectorScore) ||
      (candidate.keywordScore !== undefined && candidate.keywordScore >= this.minKeywordScore)
    );
  }

  private createResponse(
    results: KnowledgeSearchResult[],
    debug: boolean,
    degradedReasons: KnowledgeSearchDegradedReason[],
    diagnostics: Omit<KnowledgeSearchDiagnostics, 'returnedResultCount' | 'degradedReasons'>,
  ): KnowledgeSearchResponse {
    return {
      results,
      degradedMode: degradedReasons.length > 0,
      ...(debug
        ? {
            diagnostics: {
              ...diagnostics,
              returnedResultCount: results.length,
              degradedReasons,
            },
          }
        : {}),
    };
  }

  private searchKeywordCandidates(userId: string, keywordQuery: string) {
    return this.prisma.$queryRaw<KeywordCandidateRow[]>(Prisma.sql`
      SELECT
        chunk."id" AS "chunkId",
        document."id" AS "documentId",
        version."id" AS "documentVersionId",
        version."versionNumber",
        document."title",
        chunk."content",
        chunk."chunkIndex",
        chunk."pageStart",
        chunk."pageEnd",
        chunk."sectionTitle",
        ts_rank_cd(chunk."searchVector", to_tsquery('simple', ${keywordQuery})) AS "keywordScore"
      FROM "KnowledgeChunk" AS chunk
      INNER JOIN "KnowledgeDocumentVersion" AS version
        ON version."id" = chunk."documentVersionId"
      INNER JOIN "KnowledgeDocument" AS document
        ON document."id" = version."documentId"
        AND document."currentVersionId" = version."id"
      WHERE document."userId" = ${userId}
        AND version."status" = 'READY'::"KnowledgeDocumentVersionStatus"
        AND chunk."searchVector" @@ to_tsquery('simple', ${keywordQuery})
      ORDER BY "keywordScore" DESC
      LIMIT ${KEYWORD_CANDIDATE_LIMIT}
    `);
  }

  private toSearchResult(
    candidate: FusedRetrievalCandidate,
    debug: boolean,
    rerankScore: number | null,
  ): KnowledgeSearchResult {
    return {
      chunkId: candidate.chunkId,
      documentId: candidate.documentId,
      versionId: candidate.documentVersionId,
      versionNumber: candidate.versionNumber,
      documentVersionId: candidate.documentVersionId,
      title: candidate.title,
      content: candidate.content,
      score: rerankScore ?? candidate.rrfScore,
      chunkIndex: candidate.chunkIndex,
      pageStart: candidate.pageStart,
      pageEnd: candidate.pageEnd,
      sectionTitle: candidate.sectionTitle,
      vectorScore: candidate.vectorScore ?? null,
      keywordScore: candidate.keywordScore ?? null,
      rrfScore: candidate.rrfScore,
      rerankScore,
      ...(debug
        ? {
            debug: {
              vectorScore: candidate.vectorScore ?? null,
              keywordScore: candidate.keywordScore ?? null,
              vectorRank: candidate.vectorRank ?? null,
              keywordRank: candidate.keywordRank ?? null,
              rrfScore: candidate.rrfScore,
            },
          }
        : {}),
    };
  }

  private toTsQuery(keywordText: string) {
    const tokens = keywordText
      .split(/[^\p{L}\p{N}_]+/u)
      .map((token) => token.trim())
      .filter(Boolean);
    return [...new Set(tokens)].join(' | ');
  }

  private toVectorLiteral(embedding: number[]) {
    if (embedding.length === 0 || embedding.some((value) => !Number.isFinite(value))) {
      throw new Error('Query embedding must contain finite values');
    }
    return `[${embedding.join(',')}]`;
  }

  private resolvePositiveInteger(value: string | undefined, fallback: number) {
    const parsed = Number.parseInt(value ?? '', 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  private resolveScore(value: string | undefined, fallback: number) {
    if (!value?.trim()) {
      return fallback;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
  }

  private resolveRange(value: string | undefined, fallback: number, minimum: number, maximum: number) {
    if (!value?.trim()) return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
  }
}
