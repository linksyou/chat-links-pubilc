# ADR-0002: Use Hybrid Retrieval With Explicit Degradation

## Status

Accepted

## Context

Personal documents contain both semantic questions and exact names, identifiers, and numbers. Vector-only retrieval can miss rare exact terms, while keyword-only retrieval can miss paraphrases. External rerank providers improve ordering but add latency and a separate failure domain. Retrieval must also preserve per-user and active-version isolation.

## Decision

Run pgvector similarity search and PostgreSQL full-text search in parallel over the authenticated user's active `READY` versions. Merge route ranks with Reciprocal Rank Fusion using `k=60`, send at most 20 candidates to rerank, apply the configured rerank score gate, and return at most 5 chunks. If query embedding is unavailable, keep the keyword route. If rerank is unavailable, use RRF order only after a candidate passes an absolute vector or keyword gate and mark the response as degraded.

## Consequences

### Positive

- semantic paraphrases and exact terms have independent recall paths;
- provider failures degrade visibly instead of silently returning unfiltered nearest neighbors;
- PostgreSQL owns relational, text, and vector filtering in one authorization boundary;
- the debug endpoint exposes route scores and rejection counts for evaluation.

### Negative

- four score families make tuning and explanation more complex;
- embedding and rerank calls add latency and cost;
- thresholds depend on the selected models and evaluation dataset.

### Neutral

- retrieval quality claims require a fixed dataset, document versions, provider models, and thresholds;
- the included sample dataset validates format only and is not a benchmark.

## Alternatives Considered

**Vector-only retrieval:** Rejected because exact identifiers and uncommon terms need a lexical route.

**Keyword-only retrieval:** Rejected because natural-language paraphrases need a semantic route.

**Managed vector database:** Deferred because PostgreSQL + pgvector already supplies user/version filtering, transactions, HNSW, and full-text search without another operational dependency.

**Return RRF results without gates when rerank fails:** Rejected because relative rank alone does not establish absolute relevance and can force an answer for unrelated questions.

## References

- [System architecture](../architecture.md)
- [Retrieval service](../../apps/api/src/knowledge/retrieval.service.ts)
- [RAG evaluation sample](../../rag-eval.sample.json)
