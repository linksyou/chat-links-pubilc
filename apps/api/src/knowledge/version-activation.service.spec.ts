import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KnowledgeDocumentVersionStatus, Prisma } from '../generated/prisma/client';
import { VersionActivationService } from './version-activation.service';

test('marks the version ready before activating it as the current version', async () => {
  const calls: unknown[] = [];
  const tx = {
    knowledgeDocumentVersion: { update: async (args: unknown) => { calls.push(args); } },
    knowledgeDocument: { update: async (args: unknown) => { calls.push(args); } },
  } as unknown as Prisma.TransactionClient;

  await new VersionActivationService().activate(tx, 'document-1', 'version-2');

  assert.deepEqual(calls, [
    {
      where: { id: 'version-2' },
      data: { status: KnowledgeDocumentVersionStatus.READY, errorMessage: null },
    },
    { where: { id: 'document-1' }, data: { currentVersionId: 'version-2' } },
  ]);
});

test('does not change currentVersionId when ready status update fails', async () => {
  let currentVersionUpdated = false;
  const tx = {
    knowledgeDocumentVersion: { update: async () => { throw new Error('write failed'); } },
    knowledgeDocument: { update: async () => { currentVersionUpdated = true; } },
  } as unknown as Prisma.TransactionClient;

  await assert.rejects(() => new VersionActivationService().activate(tx, 'document-1', 'version-2'));
  assert.equal(currentVersionUpdated, false);
});
