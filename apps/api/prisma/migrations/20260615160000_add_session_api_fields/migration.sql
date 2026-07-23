ALTER TABLE "ChatSession" ADD COLUMN "customTitle" TEXT;
ALTER TABLE "ChatSession" ADD COLUMN "preview" TEXT NOT NULL DEFAULT '';
UPDATE "ChatSession" SET "title" = 'New Chat' WHERE "title" IS NULL OR btrim("title") = '';
ALTER TABLE "ChatSession" ALTER COLUMN "title" SET DEFAULT 'New Chat';
ALTER TABLE "ChatSession" ALTER COLUMN "title" SET NOT NULL;
