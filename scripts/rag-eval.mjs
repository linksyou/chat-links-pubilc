#!/usr/bin/env node

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

const args = process.argv.slice(2)

if (args.includes('--help')) {
  console.log(`Usage: npm run rag:eval -- [dataset.json] [--validate-only]

Environment:
  RAG_EVAL_API_URL  API origin (default: http://localhost:3001)
  RAG_EVAL_TOKEN    Bearer access token required for live evaluation

The dataset must contain a cases array. Answerable cases require at least one
expectedDocumentIds value; unanswerable cases must use an empty array.`)
  process.exit(0)
}

const datasetArgument = args.find((argument) => !argument.startsWith('--')) ?? 'rag-eval.sample.json'
const datasetPath = resolve(process.cwd(), datasetArgument)
const dataset = JSON.parse(await readFile(datasetPath, 'utf8'))
const cases = validateDataset(dataset)

if (args.includes('--validate-only')) {
  console.log(`Valid dataset: ${datasetPath} (${cases.length} cases)`)
  process.exit(0)
}

const token = process.env.RAG_EVAL_TOKEN?.trim()
if (!token) {
  throw new Error('RAG_EVAL_TOKEN is required for live evaluation. Use --validate-only to check format.')
}

const apiOrigin = (process.env.RAG_EVAL_API_URL?.trim() || 'http://localhost:3001').replace(/\/+$/, '')
const observations = []

for (const item of cases) {
  const startedAt = performance.now()
  const response = await fetch(`${apiOrigin}/knowledge/search`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ query: item.question, topK: 5, debug: true })
  })
  const latencyMs = performance.now() - startedAt
  const payload = await readPayload(response)
  if (!response.ok) {
    throw new Error(`${item.id}: HTTP ${response.status}: ${errorMessage(payload)}`)
  }
  if (!isSearchResponse(payload)) {
    throw new Error(`${item.id}: API returned an invalid knowledge search response`)
  }

  const retrievedDocumentIds = payload.results.slice(0, 5).map((result) => result.documentId)
  const relevantRanks = item.expectedDocumentIds
    .map((documentId) => retrievedDocumentIds.indexOf(documentId) + 1)
    .filter((rank) => rank > 0)
  const recallAt5 = item.unanswerable
    ? null
    : relevantRanks.length / item.expectedDocumentIds.length
  const reciprocalRank = item.unanswerable || relevantRanks.length === 0
    ? null
    : 1 / Math.min(...relevantRanks)
  const diagnostics = payload.diagnostics ?? null

  observations.push({
    id: item.id,
    unanswerable: item.unanswerable,
    resultCount: payload.results.length,
    degradedMode: payload.degradedMode,
    recallAt5,
    reciprocalRank,
    noAnswerHit: item.unanswerable ? payload.results.length === 0 : null,
    vectorCandidates: diagnostics?.vectorCandidateCount ?? null,
    keywordCandidates: diagnostics?.keywordCandidateCount ?? null,
    fusedCandidates: diagnostics?.fusedCandidateCount ?? null,
    thresholdRejected: diagnostics?.rejectedByThresholdCount ?? null,
    degradedReasons: diagnostics?.degradedReasons ?? [],
    latencyMs
  })
}

const answerable = observations.filter((item) => !item.unanswerable)
const unanswerable = observations.filter((item) => item.unanswerable)
const summary = {
  dataset: datasetPath,
  caseCount: observations.length,
  answerableCaseCount: answerable.length,
  unanswerableCaseCount: unanswerable.length,
  recallAt5: average(answerable.map((item) => item.recallAt5)),
  mrr: average(answerable.map((item) => item.reciprocalRank ?? 0)),
  noAnswerHitRate: unanswerable.length > 0
    ? unanswerable.filter((item) => item.noAnswerHit).length / unanswerable.length
    : null,
  averageRetrievalLatencyMs: average(observations.map((item) => item.latencyMs)),
  degradedCaseCount: observations.filter((item) => item.degradedMode).length,
  thresholdRejectedCandidateCount: observations.reduce(
    (sum, item) => sum + (item.thresholdRejected ?? 0),
    0
  )
}

console.table(observations.map((item) => ({
  id: item.id,
  type: item.unanswerable ? 'unanswerable' : 'answerable',
  results: item.resultCount,
  recallAt5: formatMetric(item.recallAt5),
  reciprocalRank: formatMetric(item.reciprocalRank),
  noAnswerHit: item.noAnswerHit ?? '-',
  vector: item.vectorCandidates ?? '-',
  keyword: item.keywordCandidates ?? '-',
  fused: item.fusedCandidates ?? '-',
  rejected: item.thresholdRejected ?? '-',
  degradedMode: item.degradedMode,
  degradedReasons: item.degradedReasons.join(',') || '-',
  latencyMs: item.latencyMs.toFixed(1)
})))
console.log(JSON.stringify(summary, null, 2))

function validateDataset(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.cases) || value.cases.length === 0) {
    throw new TypeError('Dataset must contain a non-empty cases array')
  }

  const ids = new Set()
  return value.cases.map((item, index) => {
    if (!item || typeof item !== 'object') throw new TypeError(`cases[${index}] must be an object`)
    if (typeof item.id !== 'string' || !item.id.trim()) throw new TypeError(`cases[${index}].id is required`)
    if (ids.has(item.id)) throw new TypeError(`Duplicate case id: ${item.id}`)
    ids.add(item.id)
    if (typeof item.question !== 'string' || !item.question.trim()) {
      throw new TypeError(`${item.id}.question is required`)
    }
    if (typeof item.unanswerable !== 'boolean') {
      throw new TypeError(`${item.id}.unanswerable must be boolean`)
    }
    if (!Array.isArray(item.expectedDocumentIds) || item.expectedDocumentIds.some((id) => typeof id !== 'string' || !id.trim())) {
      throw new TypeError(`${item.id}.expectedDocumentIds must be an array of non-empty strings`)
    }
    if (item.unanswerable && item.expectedDocumentIds.length > 0) {
      throw new TypeError(`${item.id}: unanswerable cases cannot define expectedDocumentIds`)
    }
    if (!item.unanswerable && item.expectedDocumentIds.length === 0) {
      throw new TypeError(`${item.id}: answerable cases require expectedDocumentIds`)
    }
    return {
      id: item.id.trim(),
      question: item.question.trim(),
      expectedDocumentIds: [...new Set(item.expectedDocumentIds)],
      unanswerable: item.unanswerable
    }
  })
}

async function readPayload(response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function isSearchResponse(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof value.degradedMode === 'boolean' &&
    Array.isArray(value.results) &&
    value.results.every((result) => result && typeof result.documentId === 'string') &&
    (value.diagnostics === undefined || (
      value.diagnostics &&
      typeof value.diagnostics.vectorCandidateCount === 'number' &&
      typeof value.diagnostics.keywordCandidateCount === 'number' &&
      typeof value.diagnostics.fusedCandidateCount === 'number' &&
      typeof value.diagnostics.rejectedByThresholdCount === 'number' &&
      Array.isArray(value.diagnostics.degradedReasons)
    ))
  )
}

function errorMessage(payload) {
  if (typeof payload === 'string') return payload
  if (payload && typeof payload === 'object' && typeof payload.message === 'string') return payload.message
  if (payload && typeof payload === 'object' && typeof payload.error?.message === 'string') return payload.error.message
  return 'unknown API error'
}

function average(values) {
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function formatMetric(value) {
  return value === null ? '-' : value.toFixed(4)
}
