#!/usr/bin/env node

import 'dotenv/config'
import pg from 'pg'

const REQUIRED_VECTOR_VERSION = [0, 8, 0]
const REQUIRED_INDEXES = [
  'KnowledgeChunk_embedding_hnsw_idx',
  'KnowledgeChunk_searchVector_gin_idx'
]

const connectionString = process.env.DATABASE_URL?.trim()
if (!connectionString) throw new Error('DATABASE_URL is required')

const client = new pg.Client({ connectionString })
await client.connect()

try {
  const extensionResult = await client.query(
    "SELECT extversion FROM pg_extension WHERE extname = 'vector'"
  )
  const vectorVersion = extensionResult.rows[0]?.extversion ?? null
  if (!vectorVersion) throw new Error('pgvector extension is not installed')
  if (compareVersions(parseVersion(vectorVersion), REQUIRED_VECTOR_VERSION) < 0) {
    throw new Error(`pgvector ${vectorVersion} is too old; version 0.8.0 or newer is required`)
  }

  const indexResult = await client.query(
    `SELECT indexname
     FROM pg_indexes
     WHERE tablename = 'KnowledgeChunk'
       AND indexname = ANY($1::text[])
     ORDER BY indexname`,
    [REQUIRED_INDEXES]
  )
  const indexes = indexResult.rows.map((row) => row.indexname)
  const missingIndexes = REQUIRED_INDEXES.filter((index) => !indexes.includes(index))
  if (missingIndexes.length > 0) {
    throw new Error(`Missing RAG indexes: ${missingIndexes.join(', ')}`)
  }

  const countResult = await client.query(
    `SELECT
       count(*)::int AS chunks,
       count(DISTINCT "documentVersionId")::int AS versions
     FROM "KnowledgeChunk"`
  )
  const counts = countResult.rows[0]
  const plans = counts.chunks > 0
    ? await explainOwnedVectorSearch(client)
    : {
        capability: { indexes: [], nodes: [] },
        ownedSearch: { indexes: [], nodes: [] }
      }
  const planIndexes = plans.capability.indexes
  const hnswPlanVerified = counts.chunks > 0
    ? planIndexes.includes('KnowledgeChunk_embedding_hnsw_idx')
    : null

  if (counts.chunks > 0 && !hnswPlanVerified) {
    console.log(JSON.stringify({ vectorVersion, indexes, counts, plans }, null, 2))
    throw new Error('HNSW capability plan did not use KnowledgeChunk_embedding_hnsw_idx')
  }

  console.log(JSON.stringify({
    vectorVersion,
    indexes,
    counts,
    hnswPlanVerified,
    planIndexes,
    capabilityPlanNodes: plans.capability.nodes,
    ownedSearchPlanIndexes: plans.ownedSearch.indexes,
    ownedSearchPlanNodes: plans.ownedSearch.nodes,
    note: counts.chunks > 0 ? 'HNSW plan verified' : 'No chunks; HNSW plan check skipped'
  }, null, 2))
} finally {
  await client.end()
}

async function explainOwnedVectorSearch(database) {
  const sampleResult = await database.query(
    `SELECT
       document."userId",
       chunk."embedding"::text AS embedding
     FROM "KnowledgeChunk" AS chunk
     INNER JOIN "KnowledgeDocumentVersion" AS version
       ON version."id" = chunk."documentVersionId"
     INNER JOIN "KnowledgeDocument" AS document
       ON document."id" = version."documentId"
       AND document."currentVersionId" = version."id"
     WHERE version."status" = 'READY'::"KnowledgeDocumentVersionStatus"
       AND chunk."embedding" IS NOT NULL
     LIMIT 1`
  )
  const sample = sampleResult.rows[0]
  if (!sample) {
    return {
      capability: { indexes: [], nodes: [] },
      ownedSearch: { indexes: [], nodes: [] }
    }
  }

  await database.query('BEGIN')
  try {
    await database.query('SET LOCAL enable_seqscan = off')
    await database.query("SET LOCAL hnsw.iterative_scan = 'strict_order'")
    const capabilityResult = await database.query(
      `EXPLAIN (FORMAT JSON)
       SELECT chunk."id"
       FROM "KnowledgeChunk" AS chunk
       WHERE chunk."embedding" IS NOT NULL
       ORDER BY chunk."embedding" <=> $1::vector
       LIMIT 30`,
      [sample.embedding]
    )
    const ownedSearchResult = await database.query(
      `EXPLAIN (FORMAT JSON)
       SELECT candidate."id"
       FROM "KnowledgeDocument" AS document
       INNER JOIN "KnowledgeDocumentVersion" AS version
         ON version."documentId" = document."id"
         AND document."currentVersionId" = version."id"
       CROSS JOIN LATERAL (
         SELECT
           chunk."id",
           chunk."embedding" <=> $2::vector AS distance
         FROM "KnowledgeChunk" AS chunk
         WHERE chunk."documentVersionId" = version."id"
           AND chunk."embedding" IS NOT NULL
         ORDER BY chunk."embedding" <=> $2::vector
         LIMIT 30
       ) AS candidate
       WHERE document."userId" = $1
         AND version."status" = 'READY'::"KnowledgeDocumentVersionStatus"
       ORDER BY candidate.distance
       LIMIT 30`,
      [sample.userId, sample.embedding]
    )
    const capabilityPlan = capabilityResult.rows[0]['QUERY PLAN'][0].Plan
    const ownedSearchPlan = ownedSearchResult.rows[0]['QUERY PLAN'][0].Plan
    return {
      capability: summarizePlan(capabilityPlan),
      ownedSearch: summarizePlan(ownedSearchPlan)
    }
  } finally {
    await database.query('ROLLBACK')
  }
}

function summarizePlan(plan) {
  return {
    indexes: collectPlanValues(plan, 'Index Name'),
    nodes: collectPlanValues(plan, 'Node Type')
  }
}

function collectPlanValues(plan, key, values = []) {
  if (typeof plan?.[key] === 'string') values.push(plan[key])
  for (const child of plan?.Plans ?? []) collectPlanValues(child, key, values)
  return values
}

function parseVersion(value) {
  return value.split('.').slice(0, 3).map((part) => Number.parseInt(part, 10) || 0)
}

function compareVersions(left, right) {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}
