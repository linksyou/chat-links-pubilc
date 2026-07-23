import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { AgentStepStatus, AgentStepType } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AgentModelService } from './agent-model.service';
import { AgentOrchestratorService, SYSTEM_PROMPT } from './agent-orchestrator.service';
import {
  ClientToolBrokerService,
  ClientToolExecutionError,
} from './client-tool-broker.service';
import { ToolRegistryService } from './tool-registry.service';

type PersistenceHarness = {
  maxSteps: number;
  createPersistedToolInput(toolName: string, input: unknown): unknown;
  createPersistedToolOutput(toolName: string, output: unknown): unknown;
  prepareToolOutputForModel(toolName: string, output: unknown, citations: Map<string, never>): unknown;
  createStep(
    runId: string,
    stepIndex: number,
    type: AgentStepType,
    input: {
      toolName?: string;
      input?: unknown;
      output?: unknown;
      status?: AgentStepStatus;
      latencyMs?: number;
    },
  ): Promise<unknown>;
  shouldForceFinalAnswer(toolRound: number, workspaceWriteRejected: boolean): boolean;
  toToolError(error: unknown): { code: string; message: string };
};

function createHarness(
  agentStepCreate?: (args: unknown) => Promise<unknown>,
  config: Record<string, string> = {},
) {
  const prisma = {
    agentStep: {
      create: agentStepCreate ?? (async () => ({})),
    },
  } as unknown as PrismaService;

  return new AgentOrchestratorService(
    prisma,
    {} as AgentModelService,
    {} as ToolRegistryService,
    {} as ClientToolBrokerService,
    new ConfigService(config),
  ) as unknown as PersistenceHarness;
}

test('agent tool rounds default to 12 and remain configurable', () => {
  assert.equal(createHarness().maxSteps, 12);
  assert.equal(createHarness(undefined, { AGENT_MAX_STEPS: '18' }).maxSteps, 18);
});

test('workspace_write persistence replaces file content with size and hash metadata', () => {
  const service = createHarness();
  const content = "const localSecret = 'local-only';\n";
  const persisted = service.createPersistedToolInput('workspace_write', {
    path: 'src/private.ts',
    operation: 'replace',
    expectedSha256: 'a'.repeat(64),
    content,
    ignored: 'not persisted',
  });

  assert.deepEqual(persisted, {
    path: 'src/private.ts',
    operation: 'replace',
    expectedSha256: 'a'.repeat(64),
    contentByteSize: Buffer.byteLength(content, 'utf8'),
    contentSha256: createHash('sha256').update(content, 'utf8').digest('hex'),
    contentOmitted: true,
  });
  const databaseRepresentation = JSON.stringify(persisted);
  assert.doesNotMatch(databaseRepresentation, /local-only/);
  assert.doesNotMatch(databaseRepresentation, /"content":/);
});

test('workspace_read and workspace_search persistence omit local file text', () => {
  const service = createHarness();
  const readContent = 'private file body that must remain in model context';
  const readOutput = {
    path: 'src/private.ts',
    content: readContent,
    byteSize: 51,
    sha256: 'b'.repeat(64),
  };
  const searchText = "const apiToken = 'private-match';";
  const searchOutput = {
    query: 'apiToken',
    matches: [{ path: 'src/private.ts', line: 7, text: searchText }],
    filesScanned: 12,
    bytesScanned: 2048,
    truncated: false,
  };

  assert.deepEqual(service.createPersistedToolOutput('workspace_read', readOutput), {
    path: 'src/private.ts',
    byteSize: 51,
    sha256: 'b'.repeat(64),
    contentOmitted: true,
  });
  assert.deepEqual(service.createPersistedToolOutput('workspace_search', searchOutput), {
    matches: [{ path: 'src/private.ts', line: 7 }],
    query: 'apiToken',
    filesScanned: 12,
    bytesScanned: 2048,
    truncated: false,
  });

  const databaseRepresentation = JSON.stringify({
    read: service.createPersistedToolOutput('workspace_read', readOutput),
    search: service.createPersistedToolOutput('workspace_search', searchOutput),
  });
  assert.doesNotMatch(databaseRepresentation, /private file body|private-match/);
  assert.doesNotMatch(databaseRepresentation, /"content":|"text":/);
});

test('AgentStep database writes and SSE records use the redacted workspace representation', async () => {
  let databaseData: Record<string, unknown> | undefined;
  const service = createHarness(async (args) => {
    databaseData = (args as { data: Record<string, unknown> }).data;
    return {
      id: 'step-1',
      ...databaseData,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  });
  const localFileBody = 'database must never receive this local file body';

  const sseStep = await service.createStep('run-1', 0, AgentStepType.TOOL_RESULT, {
    toolName: 'workspace_read',
    input: { path: 'src/private.ts' },
    output: {
      path: 'src/private.ts',
      content: localFileBody,
      byteSize: 48,
      sha256: 'c'.repeat(64),
    },
    status: AgentStepStatus.COMPLETED,
  });

  const databaseRepresentation = JSON.stringify(databaseData);
  const sseRepresentation = JSON.stringify(sseStep);
  assert.doesNotMatch(databaseRepresentation, /local file body|"content":/);
  assert.doesNotMatch(sseRepresentation, /local file body|"content":/);
  assert.deepEqual(databaseData?.output, {
    path: 'src/private.ts',
    byteSize: 48,
    sha256: 'c'.repeat(64),
    contentOmitted: true,
  });
});

test('workspace_write AgentStep input never contains file content', async () => {
  let databaseData: Record<string, unknown> | undefined;
  const service = createHarness(async (args) => {
    databaseData = (args as { data: Record<string, unknown> }).data;
    return {
      id: 'step-write',
      ...databaseData,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  });

  const sseStep = await service.createStep('run-1', 1, AgentStepType.TOOL_CALL, {
    toolName: 'workspace_write',
    input: {
      path: 'src/app.ts',
      operation: 'replace',
      expectedSha256: 'e'.repeat(64),
      content: 'sensitive local file body',
    },
  });

  assert.doesNotMatch(JSON.stringify(databaseData), /sensitive local file body|"content":/);
  assert.doesNotMatch(JSON.stringify(sseStep), /sensitive local file body|"content":/);
});

test('system prompt enforces the workspace edit lifecycle', () => {
  assert.match(SYSTEM_PROMPT, /must read each file with workspace_read before modifying it/);
  assert.match(SYSTEM_PROMPT, /always pass expectedSha256 from the most recent workspace_read/);
  assert.match(SYSTEM_PROMPT, /FILE_ALREADY_EXISTS or FILE_CONFLICT, read that file again/);
  assert.match(SYSTEM_PROMPT, /After every successful workspace_write, read the file again and verify/);
  assert.match(SYSTEM_PROMPT, /USER_REJECTED, stop modifying that file/);
});

test('workspace file content remains available to the model and other tools are unchanged', () => {
  const service = createHarness();
  const workspaceOutput = {
    path: 'src/private.ts',
    content: 'full local source for model reasoning',
    byteSize: 37,
    sha256: 'd'.repeat(64),
  };
  const webOutput = { results: [{ title: 'Public result', content: 'public content' }] };

  assert.strictEqual(
    service.prepareToolOutputForModel('workspace_read', workspaceOutput, new Map<string, never>()),
    workspaceOutput,
  );
  assert.strictEqual(service.createPersistedToolOutput('web_research', webOutput), webOutput);
  assert.deepEqual(
    service.createPersistedToolInput('knowledge_list_documents', { status: 'ready' }),
    { status: 'ready' },
  );
});

test('USER_REJECTED remains a tool error and forces the next turn to be final', () => {
  const service = createHarness();
  const error = service.toToolError(
    new ClientToolExecutionError('USER_REJECTED', 'User rejected workspace change: src/app.ts'),
  );

  assert.deepEqual(error, {
    code: 'USER_REJECTED',
    message: 'User rejected workspace change: src/app.ts',
  });
  assert.equal(service.shouldForceFinalAnswer(1, true), true);
  assert.equal(service.shouldForceFinalAnswer(1, false), false);
});
