import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentTool } from './agent-tool';
import { ToolRegistryService } from './tool-registry.service';

function createTool(name: string, execute?: AgentTool['execute']): AgentTool {
  return {
    name,
    description: `${name} description`,
    parameters: { type: 'object', additionalProperties: false },
    execute: execute ?? (async (input) => ({ input, tool: name })),
  };
}

test('registers and dispatches multiple tools by name', async () => {
  const registry = new ToolRegistryService(
    [createTool('first'), createTool('second')],
    new ConfigService({ AGENT_TOOL_TIMEOUT_MS: '100' }),
  );

  assert.deepEqual(
    registry.definitions().map((definition) => definition.function.name),
    ['first', 'second'],
  );
  assert.deepEqual(
    await registry.execute('user-1', 'second', { value: 2 }),
    { input: { value: 2 }, tool: 'second' },
  );
});

test('advertises client tools only when a browser workspace is enabled', () => {
  const registry = new ToolRegistryService(
    [
      createTool('server-tool'),
      {
        name: 'workspace_read',
        description: 'Read workspace',
        execution: 'client',
        parameters: { type: 'object', additionalProperties: false },
      },
    ],
    new ConfigService(),
  );

  assert.deepEqual(
    registry.definitions().map((definition) => definition.function.name),
    ['server-tool'],
  );
  assert.deepEqual(
    registry.definitions({ includeClientTools: true }).map((definition) => definition.function.name),
    ['server-tool', 'workspace_read'],
  );
  assert.equal(registry.isClientTool('workspace_read'), true);
});

test('advertises private knowledge tools only when knowledge is enabled', () => {
  const registry = new ToolRegistryService(
    [
      createTool('server-tool'),
      createTool('knowledge_search'),
      createTool('knowledge_list_documents'),
    ],
    new ConfigService(),
  );

  assert.deepEqual(
    registry.definitions().map((definition) => definition.function.name),
    ['server-tool'],
  );
  assert.deepEqual(
    registry.definitions({ knowledgeEnabled: true }).map((definition) => definition.function.name),
    ['server-tool', 'knowledge_search', 'knowledge_list_documents'],
  );
});

test('rejects duplicate and unknown tool names', async () => {
  assert.throws(
    () => new ToolRegistryService(
      [createTool('same'), createTool('same')],
      new ConfigService(),
    ),
    /Duplicate agent tool registration/,
  );

  const registry = new ToolRegistryService([createTool('known')], new ConfigService());
  await assert.rejects(
    registry.execute('user-1', 'missing', {}),
    (error: unknown) => error instanceof BadRequestException,
  );
});

test('bounds tool execution with the configured timeout', async () => {
  const registry = new ToolRegistryService(
    [createTool('slow', () => new Promise(() => undefined))],
    new ConfigService({ AGENT_TOOL_TIMEOUT_MS: '5' }),
  );

  await assert.rejects(
    registry.execute('user-1', 'slow', {}),
    (error: unknown) => error instanceof DOMException && error.name === 'TimeoutError',
  );
});

test('honors a tool-specific timeout override', async () => {
  const slowTool = createTool('slow-override', () => new Promise(() => undefined));
  Object.defineProperty(slowTool, 'timeoutMs', { value: 5 });
  const registry = new ToolRegistryService(
    [slowTool],
    new ConfigService({ AGENT_TOOL_TIMEOUT_MS: '1000' }),
  );

  await assert.rejects(
    registry.execute('user-1', 'slow-override', {}),
    (error: unknown) => error instanceof DOMException && error.name === 'TimeoutError',
  );
});

test('propagates caller cancellation to a running tool', async () => {
  const controller = new AbortController();
  const registry = new ToolRegistryService(
    [createTool('waiting', () => new Promise(() => undefined))],
    new ConfigService({ AGENT_TOOL_TIMEOUT_MS: '1000' }),
  );

  const execution = registry.execute('user-1', 'waiting', {}, controller.signal);
  controller.abort(new DOMException('Stopped', 'AbortError'));
  await assert.rejects(
    execution,
    (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
  );
});
