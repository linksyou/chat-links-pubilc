-- This project intentionally discards the original personal knowledge base data.
-- Existing files can be re-uploaded after the versioned ingestion pipeline is ready.
-- Verify the server capability before running any destructive statement.
CREATE EXTENSION IF NOT EXISTS vector;

TRUNCATE TABLE "KnowledgeChunk", "KnowledgeDocument" CASCADE;

ALTER TYPE "KnowledgeDocumentStatus" RENAME TO "KnowledgeDocumentVersionStatus";

DROP INDEX "KnowledgeDocument_storageKey_key";
DROP INDEX "KnowledgeDocument_userId_idx";
DROP INDEX "KnowledgeDocument_userId_status_idx";

ALTER TABLE "KnowledgeDocument"
  DROP COLUMN "originalName",
  DROP COLUMN "mimeType",
  DROP COLUMN "byteSize",
  DROP COLUMN "storageKey",
  DROP COLUMN "status",
  DROP COLUMN "errorMessage",
  ADD COLUMN "currentVersionId" TEXT;

CREATE TABLE "KnowledgeDocumentVersion" (
  "id" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "versionNumber" INTEGER NOT NULL,
  "originalName" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "storageKey" TEXT NOT NULL,
  "contentHash" VARCHAR(64) NOT NULL,
  "status" "KnowledgeDocumentVersionStatus" NOT NULL DEFAULT 'PENDING',
  "errorMessage" TEXT,
  "parserVersion" TEXT NOT NULL,
  "chunkerVersion" TEXT NOT NULL,
  "embeddingModel" TEXT NOT NULL,
  "embeddingDimensions" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "KnowledgeDocumentVersion_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "KnowledgeChunk" DROP CONSTRAINT "KnowledgeChunk_documentId_fkey";
ALTER TABLE "KnowledgeChunk" DROP CONSTRAINT "KnowledgeChunk_userId_fkey";

DROP INDEX "KnowledgeChunk_documentId_chunkIndex_key";
DROP INDEX "KnowledgeChunk_userId_idx";
DROP INDEX "KnowledgeChunk_documentId_idx";

ALTER TABLE "KnowledgeChunk"
  DROP COLUMN "documentId",
  DROP COLUMN "userId",
  DROP COLUMN "embedding",
  ADD COLUMN "documentVersionId" TEXT NOT NULL,
  ADD COLUMN "pageStart" INTEGER,
  ADD COLUMN "pageEnd" INTEGER,
  ADD COLUMN "sectionTitle" TEXT,
  ADD COLUMN "keywordText" TEXT NOT NULL,
  ADD COLUMN "embedding" vector(1024),
  ADD COLUMN "searchVector" tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, COALESCE("keywordText", ''))) STORED;

CREATE UNIQUE INDEX "KnowledgeDocument_currentVersionId_key"
  ON "KnowledgeDocument"("currentVersionId");
CREATE INDEX "KnowledgeDocument_userId_updatedAt_idx"
  ON "KnowledgeDocument"("userId", "updatedAt");

CREATE UNIQUE INDEX "KnowledgeDocumentVersion_storageKey_key"
  ON "KnowledgeDocumentVersion"("storageKey");
CREATE UNIQUE INDEX "KnowledgeDocumentVersion_documentId_versionNumber_key"
  ON "KnowledgeDocumentVersion"("documentId", "versionNumber");
CREATE INDEX "KnowledgeDocumentVersion_documentId_status_idx"
  ON "KnowledgeDocumentVersion"("documentId", "status");
CREATE INDEX "KnowledgeDocumentVersion_documentId_contentHash_idx"
  ON "KnowledgeDocumentVersion"("documentId", "contentHash");

CREATE UNIQUE INDEX "KnowledgeChunk_documentVersionId_chunkIndex_key"
  ON "KnowledgeChunk"("documentVersionId", "chunkIndex");
CREATE INDEX "KnowledgeChunk_documentVersionId_idx"
  ON "KnowledgeChunk"("documentVersionId");
CREATE INDEX "KnowledgeChunk_documentVersionId_pageStart_idx"
  ON "KnowledgeChunk"("documentVersionId", "pageStart");
CREATE INDEX "KnowledgeChunk_embedding_hnsw_idx"
  ON "KnowledgeChunk" USING hnsw ("embedding" vector_cosine_ops)
  WHERE "embedding" IS NOT NULL;
CREATE INDEX "KnowledgeChunk_searchVector_gin_idx"
  ON "KnowledgeChunk" USING gin ("searchVector");

ALTER TABLE "KnowledgeDocumentVersion"
  ADD CONSTRAINT "KnowledgeDocumentVersion_documentId_fkey"
  FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "KnowledgeDocument"
  ADD CONSTRAINT "KnowledgeDocument_currentVersionId_fkey"
  FOREIGN KEY ("currentVersionId") REFERENCES "KnowledgeDocumentVersion"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "KnowledgeChunk"
  ADD CONSTRAINT "KnowledgeChunk_documentVersionId_fkey"
  FOREIGN KEY ("documentVersionId") REFERENCES "KnowledgeDocumentVersion"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
