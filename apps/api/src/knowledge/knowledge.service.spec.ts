import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { KnowledgeDocumentVersionStatus, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentIngestionService } from './document-ingestion.service';
import { KnowledgeService } from './knowledge.service';
import { RetrievalService } from './retrieval.service';
import { VersionActivationService } from './version-activation.service';

type VersionFixture = {
  id: string;
  documentId: string;
  status: KnowledgeDocumentVersionStatus;
  storageKey: string;
  document: { _count: { versions: number } };
};

function createService(version: VersionFixture) {
  const calls = {
    activated: [] as Array<{ documentId: string; versionId: string }>,
    deleted: [] as string[],
    documentsDeleted: [] as string[],
    removed: [] as string[],
  };
  const tx = {
    knowledgeDocumentVersion: {
      delete: async ({ where }: { where: { id: string } }) => {
        calls.deleted.push(where.id);
      },
    },
    knowledgeDocument: {
      delete: async ({ where }: { where: { id: string } }) => {
        calls.documentsDeleted.push(where.id);
      },
    },
  } as unknown as Prisma.TransactionClient;
  const prisma = {
    knowledgeDocumentVersion: {
      findFirst: async () => version,
    },
    $transaction: async (operation: (transaction: Prisma.TransactionClient) => Promise<unknown>) => operation(tx),
  } as unknown as PrismaService;
  const ingestion = {
    removeStoredFiles: async (keys: string[]) => {
      calls.removed.push(...keys);
    },
  } as unknown as DocumentIngestionService;
  const activation = {
    activate: async (_tx: Prisma.TransactionClient, documentId: string, versionId: string) => {
      calls.activated.push({ documentId, versionId });
    },
  } as VersionActivationService;

  return {
    calls,
    service: new KnowledgeService(
      prisma,
      ingestion,
      {} as RetrievalService,
      activation,
    ),
  };
}

test('rejects activation when the owned historical version is not ready', async () => {
  const { service, calls } = createService({
    id: 'version-2',
    documentId: 'document-1',
    status: KnowledgeDocumentVersionStatus.ERROR,
    storageKey: 'documents/version-2.pdf',
    document: { _count: { versions: 2 } },
  });

  await assert.rejects(
    () => service.activateVersion('user-1', 'document-1', 'version-2'),
    BadRequestException,
  );
  assert.deepEqual(calls.activated, []);
});

test('activates a ready owned historical version inside a transaction', async () => {
  const { service, calls } = createService({
    id: 'version-2',
    documentId: 'document-1',
    status: KnowledgeDocumentVersionStatus.READY,
    storageKey: 'documents/version-2.pdf',
    document: { _count: { versions: 2 } },
  });

  await service.activateVersion('user-1', 'document-1', 'version-2');

  assert.deepEqual(calls.activated, [{ documentId: 'document-1', versionId: 'version-2' }]);
});

test('rejects deletion when a version is not failed', async () => {
  const { service, calls } = createService({
    id: 'version-2',
    documentId: 'document-1',
    status: KnowledgeDocumentVersionStatus.READY,
    storageKey: 'documents/version-2.pdf',
    document: { _count: { versions: 2 } },
  });

  await assert.rejects(
    () => service.deleteFailedVersion('user-1', 'document-1', 'version-2'),
    BadRequestException,
  );
  assert.deepEqual(calls.deleted, []);
});

test('deletes a failed version and removes its stored file', async () => {
  const { service, calls } = createService({
    id: 'version-2',
    documentId: 'document-1',
    status: KnowledgeDocumentVersionStatus.ERROR,
    storageKey: 'documents/version-2.pdf',
    document: { _count: { versions: 2 } },
  });

  const result = await service.deleteFailedVersion('user-1', 'document-1', 'version-2');

  assert.deepEqual(result, { success: true, documentDeleted: false });
  assert.deepEqual(calls.deleted, ['version-2']);
  assert.deepEqual(calls.documentsDeleted, []);
  assert.deepEqual(calls.removed, ['documents/version-2.pdf']);
});

test('deletes the logical document when its only version failed', async () => {
  const { service, calls } = createService({
    id: 'version-1',
    documentId: 'document-1',
    status: KnowledgeDocumentVersionStatus.ERROR,
    storageKey: 'documents/version-1.pdf',
    document: { _count: { versions: 1 } },
  });

  const result = await service.deleteFailedVersion('user-1', 'document-1', 'version-1');

  assert.deepEqual(result, { success: true, documentDeleted: true });
  assert.deepEqual(calls.deleted, []);
  assert.deepEqual(calls.documentsDeleted, ['document-1']);
  assert.deepEqual(calls.removed, ['documents/version-1.pdf']);
});
