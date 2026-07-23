import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { EmbeddingService } from './embedding.service';
import { KeywordTextService } from './keyword-text.service';
import { RerankService } from './rerank.service';
import {
  RetrievalCandidate,
  RetrievalService,
  mapRerankResults,
  reciprocalRankFusion,
} from './retrieval.service';

const candidate = (chunkId: string, score: number): RetrievalCandidate => ({
  chunkId,
  documentId: `document-${chunkId}`,
  documentVersionId: `version-${chunkId}`,
  versionNumber: 1,
  title: `Title ${chunkId}`,
  content: `Content ${chunkId}`,
  chunkIndex: 0,
  pageStart: null,
  pageEnd: null,
  sectionTitle: null,
  score,
});

test('RRF combines route ranks with k=60', () => {
  const fused = reciprocalRankFusion(
    [candidate('a', 0.9), candidate('b', 0.8)],
    [candidate('b', 0.7), candidate('c', 0.6)],
  );

  assert.deepEqual(fused.map((row) => row.chunkId), ['b', 'a', 'c']);
  assert.equal(fused[0].vectorRank, 2);
  assert.equal(fused[0].keywordRank, 1);
  assert.equal(fused[0].rrfScore, 1 / 62 + 1 / 61);
});

test('RRF keeps single-route hits', () => {
  const [fused] = reciprocalRankFusion([candidate('vector-only', 0.75)], []);

  assert.equal(fused.chunkId, 'vector-only');
  assert.equal(fused.vectorScore, 0.75);
  assert.equal(fused.vectorRank, 1);
  assert.equal(fused.keywordScore, undefined);
  assert.equal(fused.keywordRank, undefined);
  assert.equal(fused.rrfScore, 1 / 61);
});

test('RRF merges duplicate chunks from vector and keyword routes', () => {
  const fused = reciprocalRankFusion(
    [candidate('shared', 0.92)],
    [candidate('shared', 0.81)],
  );

  assert.equal(fused.length, 1);
  assert.equal(fused[0].vectorScore, 0.92);
  assert.equal(fused[0].keywordScore, 0.81);
  assert.equal(fused[0].rrfScore, 2 / 61);
});

test('empty query returns no results without embedding or database work', async () => {
  let embeddingCalls = 0;
  let databaseCalls = 0;
  const service = createService({
    queryRaw: async () => {
      databaseCalls += 1;
      return [];
    },
    embedQuery: async () => {
      embeddingCalls += 1;
      return [1, 0];
    },
  });

  assert.deepEqual(await service.search('user-1', '   '), { results: [], degradedMode: false });
  assert.equal(embeddingCalls, 0);
  assert.equal(databaseCalls, 0);
});

test('hybrid SQL is parameterized and isolates both routes to the current READY user version', async () => {
  const rawQueries: Array<{ sql: string; values: unknown[] }> = [];
  const unsafeUserId = "user-1' OR TRUE --";
  let tokenizedQuery = '';
  const service = createService({
    queryRaw: async (query) => {
      rawQueries.push(query as { sql: string; values: unknown[] });
      return [];
    },
    embedQuery: async () => [1, 0],
    keywordText: (query) => {
      tokenizedQuery = query;
      return '中文 检索';
    },
  });

  await service.search(unsafeUserId, '中文检索');

  assert.equal(rawQueries.length, 2);
  for (const query of rawQueries) {
    assert.match(query.sql, /document\."userId" = \?/);
    assert.match(query.sql, /document\."currentVersionId" = version\."id"/);
    assert.match(query.sql, /version\."status" = 'READY'/);
    assert.equal(query.sql.includes(unsafeUserId), false);
    assert.equal(query.values.includes(unsafeUserId), true);
    assert.equal(query.values.includes(30), true);
  }
  const vectorQuery = rawQueries.find((query) => query.sql.includes('"vectorScore"'));
  const keywordQuery = rawQueries.find((query) => query.sql.includes('"keywordScore"'));
  assert.ok(vectorQuery);
  assert.ok(keywordQuery);
  assert.match(vectorQuery.sql, /chunk\."embedding" <=> \?/);
  assert.match(vectorQuery.sql, /set_config\('hnsw\.iterative_scan', 'strict_order', true\)/);
  assert.match(vectorQuery.sql, /CROSS JOIN LATERAL/);
  assert.match(vectorQuery.sql, /chunk\."documentVersionId" = version\."id"/);
  assert.match(keywordQuery.sql, /to_tsquery\('simple', \?\)/);
  assert.equal(keywordQuery.values.includes('中文 | 检索'), true);
  assert.equal(tokenizedQuery, '中文检索');
});

test('debug mode returns route scores and ranks while normal results do not', async () => {
  const service = createService({
    queryRaw: async (query) => {
      const sql = (query as { sql: string }).sql;
      if (sql.includes('"vectorScore"')) {
        return [{ ...candidate('shared', 0.91), vectorScore: 0.91 }];
      }
      return [{ ...candidate('shared', 0.82), keywordScore: 0.82 }];
    },
    embedQuery: async () => [1, 0],
    keywordText: () => 'hybrid search',
  });

  const normal = await service.search('user-1', 'hybrid search');
  const debug = await service.search('user-1', 'hybrid search', 20, undefined, true);

  assert.equal(normal.results[0].debug, undefined);
  assert.deepEqual(debug.results[0].debug, {
    vectorScore: 0.91,
    keywordScore: 0.82,
    vectorRank: 1,
    keywordRank: 1,
    rrfScore: 2 / 61,
  });
  assert.deepEqual(debug.diagnostics, {
    vectorCandidateCount: 1,
    keywordCandidateCount: 1,
    fusedCandidateCount: 1,
    rerankCandidateCount: 1,
    rejectedByThresholdCount: 0,
    returnedResultCount: 1,
    thresholdMode: 'rerank',
    degradedReasons: [],
  });
});

test('keyword retrieval remains available when query embedding fails', async () => {
  let vectorDatabaseCalls = 0;
  const service = createService({
    queryRaw: async (query) => {
      const sql = (query as { sql: string }).sql;
      if (sql.includes('"vectorScore"')) {
        vectorDatabaseCalls += 1;
        return [];
      }
      return [{ ...candidate('keyword-only', 0.4), keywordScore: 0.4 }];
    },
    embedQuery: async () => {
      throw new Error('embedding provider unavailable');
    },
    keywordText: () => 'keyword only',
  });

  const response = await service.search('user-1', 'keyword only', 5, undefined, true);

  assert.equal(vectorDatabaseCalls, 0);
  assert.deepEqual(response.results.map((row) => row.chunkId), ['keyword-only']);
  assert.equal(response.degradedMode, true);
  assert.deepEqual(response.diagnostics?.degradedReasons, ['vector_unavailable']);
});

test('rerank indexes map back to the original RRF candidates', () => {
  const fused = reciprocalRankFusion(
    [candidate('first', 0.9), candidate('second', 0.8), candidate('third', 0.7)],
    [],
  );

  const reranked = mapRerankResults(fused, [
    { index: 2, score: 0.95 },
    { index: 0, score: 0.75 },
  ]);

  assert.deepEqual(reranked.map((row) => row.chunkId), ['third', 'first']);
  assert.deepEqual(reranked.map((row) => row.rerankScore), [0.95, 0.75]);
});

test('successful rerank applies the minimum score and sends only the RRF top 20', async () => {
  const rows = Array.from({ length: 25 }, (_, index) => ({
    ...candidate(`chunk-${index}`, 1 - index / 100),
    vectorScore: 1 - index / 100,
  }));
  let rerankDocumentCount = 0;
  const service = createService({
    queryRaw: async (query) => ((query as { sql: string }).sql.includes('"vectorScore"') ? rows : []),
    embedQuery: async () => [1, 0],
    rerank: async (_query, documents) => {
      rerankDocumentCount = documents.length;
      return [
        { index: 2, score: 0.95 },
        { index: 1, score: 0.2 },
        { index: 0, score: 0.199 },
        { index: 3, score: 0.1 },
      ];
    },
  });

  const response = await service.search('user-1', 'threshold query', 20);

  assert.equal(rerankDocumentCount, 20);
  assert.equal(response.degradedMode, false);
  assert.deepEqual(response.results.map((row) => row.chunkId), ['chunk-2', 'chunk-1']);
  assert.deepEqual(response.results.map((row) => row.rerankScore), [0.95, 0.2]);
  assert.equal(response.results[0].versionId, 'version-chunk-2');
  assert.equal(response.results[0].versionNumber, 1);
});

test('rerank failure applies fallback relevance thresholds and reports rejected candidates', async () => {
  const vectorScores = [0.9, 0.61, 0.49, 0.34, 0.1];
  const rows = vectorScores.map((score, index) => ({
    ...candidate(`fallback-${index}`, score),
    vectorScore: score,
  }));
  const service = createService({
    queryRaw: async (query) => ((query as { sql: string }).sql.includes('"vectorScore"') ? rows : []),
    embedQuery: async () => [1, 0],
    rerank: async () => {
      throw new Error('provider timeout');
    },
    config: {
      RAG_MIN_VECTOR_SCORE: '0.5',
      RAG_MIN_KEYWORD_SCORE: '0.05',
    },
  });

  const response = await service.search('user-1', 'fallback query', 20, undefined, true);

  assert.equal(response.degradedMode, true);
  assert.deepEqual(
    response.results.map((row) => row.chunkId),
    ['fallback-0', 'fallback-1'],
  );
  assert.equal(response.results[0].rerankScore, null);
  assert.equal(response.results[0].score, response.results[0].rrfScore);
  assert.equal(response.diagnostics?.thresholdMode, 'fallback');
  assert.equal(response.diagnostics?.rejectedByThresholdCount, 3);
  assert.deepEqual(response.diagnostics?.degradedReasons, ['rerank_unavailable']);
});

function createService(options: {
  queryRaw: (query: unknown) => Promise<unknown[]>;
  embedQuery: () => Promise<number[]>;
  keywordText?: (query: string) => string;
  rerank?: (
    query: string,
    documents: string[],
  ) => Promise<Array<{ index: number; score: number }>>;
  config?: Record<string, string>;
}) {
  const prisma = {
    $queryRaw: options.queryRaw,
  } as unknown as PrismaService;
  const embeddingService = {
    embedQuery: options.embedQuery,
  } as unknown as EmbeddingService;
  const keywordTextService = {
    create: options.keywordText ?? ((value: string) => value),
  } as unknown as KeywordTextService;
  const rerankService = {
    rerank:
      options.rerank ??
      (async (_query: string, documents: string[]) =>
        documents.map((_document, index) => ({ index, score: 1 - index / 100 }))),
  } as unknown as RerankService;
  const configService = {
    get: (key: string) => options.config?.[key],
  } as unknown as ConfigService;

  return new RetrievalService(
    prisma,
    embeddingService,
    keywordTextService,
    rerankService,
    configService,
  );
}
