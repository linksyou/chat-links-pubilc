-- Run with:
--   psql "$DATABASE_URL" -v user_id='the-user-id' -f prisma/diagnostics/explain-hnsw.sql
--
-- `enable_seqscan=off` is scoped to this transaction. It demonstrates that the
-- cosine ORDER BY can use KnowledgeChunk_embedding_hnsw_idx even on a small
-- development data set where PostgreSQL might reasonably prefer a sequential scan.

\if :{?user_id}
\else
  \echo 'Pass -v user_id=... to select an owned READY document version.'
  \quit
\endif

SELECT chunk."embedding"::text AS query_vector
FROM "KnowledgeChunk" AS chunk
INNER JOIN "KnowledgeDocumentVersion" AS version
  ON version."id" = chunk."documentVersionId"
INNER JOIN "KnowledgeDocument" AS document
  ON document."id" = version."documentId"
  AND document."currentVersionId" = version."id"
WHERE document."userId" = :'user_id'
  AND version."status" = 'READY'::"KnowledgeDocumentVersionStatus"
  AND chunk."embedding" IS NOT NULL
LIMIT 1
\gset

\if :{?query_vector}
\else
  \echo 'No embedded chunk exists for this user in a current READY version.'
  \quit
\endif

BEGIN;
SET LOCAL enable_seqscan = off;
SET LOCAL hnsw.iterative_scan = strict_order;

EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT
  chunk."id",
  1 - (chunk."embedding" <=> :'query_vector'::vector) AS "vectorScore"
FROM "KnowledgeChunk" AS chunk
INNER JOIN "KnowledgeDocumentVersion" AS version
  ON version."id" = chunk."documentVersionId"
INNER JOIN "KnowledgeDocument" AS document
  ON document."id" = version."documentId"
  AND document."currentVersionId" = version."id"
WHERE document."userId" = :'user_id'
  AND version."status" = 'READY'::"KnowledgeDocumentVersionStatus"
  AND chunk."embedding" IS NOT NULL
ORDER BY chunk."embedding" <=> :'query_vector'::vector
LIMIT 30;

ROLLBACK;

-- Expected plan fragment:
-- Index Scan using "KnowledgeChunk_embedding_hnsw_idx" on "KnowledgeChunk"
