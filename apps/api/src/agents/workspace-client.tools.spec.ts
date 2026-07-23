import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspaceClientTools } from './workspace-client.tools';

test('workspace_write advertises create/replace conflict protection', () => {
  const workspaceWrite = createWorkspaceClientTools().find(
    (tool) => tool.name === 'workspace_write',
  );

  assert.ok(workspaceWrite);
  assert.deepEqual(workspaceWrite.parameters.required, [
    'path',
    'content',
    'operation',
  ]);
  const operation = workspaceWrite.parameters.properties?.operation as Record<string, unknown>;
  const expectedSha256 = workspaceWrite.parameters.properties?.expectedSha256 as Record<string, unknown>;
  assert.deepEqual({ type: operation?.type, enum: operation?.enum }, {
    type: 'string',
    enum: ['create', 'replace'],
  });
  assert.equal(typeof operation?.description, 'string');
  assert.deepEqual({ type: expectedSha256?.type, pattern: expectedSha256?.pattern }, {
    type: 'string',
    pattern: '^[a-fA-F0-9]{64}$',
  });
  assert.equal(typeof expectedSha256?.description, 'string');
  assert.deepEqual(workspaceWrite.parameters.allOf, [
    {
      if: {
        properties: { operation: { const: 'replace' } },
        required: ['operation'],
      },
      then: { required: ['expectedSha256'] },
    },
  ]);
});
