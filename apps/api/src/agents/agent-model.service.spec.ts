import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { AgentToolDefinition } from './agent-tool';
import { AgentModelService } from './agent-model.service';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('reconstructs native tool calls split across streamed chunks', async () => {
  const toolDefinition: AgentToolDefinition = {
    type: 'function',
    function: {
      name: 'knowledge_search',
      description: 'Search knowledge',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
  };
  let requestBody: Record<string, unknown> | undefined;
  const events = [
    {
      choices: [{ delta: { tool_calls: [{
        index: 0,
        id: 'call_',
        type: 'function',
        function: { name: 'knowledge_', arguments: '{"query":"' },
      }] } }],
    },
    {
      choices: [{ delta: { tool_calls: [{
        index: 0,
        id: '123',
        function: { name: 'search', arguments: 'alpha"}' },
      }] } }],
    },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 11, completion_tokens: 4, total_tokens: 15 } },
  ];
  const encodedEvents = events.map((event) => `data: ${JSON.stringify(event)}\n\n`);
  encodedEvents.push('data: [DONE]\n\n');

  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(controller) {
          for (const event of encodedEvents) {
            controller.enqueue(encoder.encode(event));
          }
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    );
  };

  const service = new AgentModelService(new ConfigService({
    AI_API_URL: 'https://example.test/v1',
    AI_MODEL: 'test-model',
  }));
  const usageEvents: unknown[] = [];
  const result = await service.streamChat(
    [{ role: 'user', content: 'Find alpha' }],
    { responseMode: 'quick' },
    { tools: [toolDefinition], toolChoice: 'auto' },
    {
      signal: new AbortController().signal,
      onContent: () => undefined,
      onReasoning: () => undefined,
      onUsage: (usage) => usageEvents.push(usage),
    },
  );

  assert.equal(requestBody?.tool_choice, 'auto');
  assert.deepEqual(requestBody?.tools, [toolDefinition]);
  assert.equal(result.finishReason, 'tool_calls');
  assert.deepEqual(result.toolCalls, [{
    id: 'call_123',
    type: 'function',
    function: { name: 'knowledge_search', arguments: '{"query":"alpha"}' },
  }]);
  assert.deepEqual(result.usage, { promptTokens: 11, completionTokens: 4, totalTokens: 15 });
  assert.equal(usageEvents.length, 1);
});

test('accepts a content response with no tool calls', async () => {
  const encoder = new TextEncoder();
  globalThis.fetch = async () => new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Final answer' }, finish_reason: 'stop' }] })}\n\n`,
        ));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }),
    { status: 200 },
  );

  const service = new AgentModelService(new ConfigService({
    AI_API_URL: 'https://example.test/v1',
  }));
  const result = await service.streamChat(
    [{ role: 'user', content: 'Hello' }],
    {},
    { tools: [], toolChoice: 'none' },
    {
      signal: new AbortController().signal,
      onContent: () => undefined,
      onReasoning: () => undefined,
      onUsage: () => undefined,
    },
  );

  assert.equal(result.content, 'Final answer');
  assert.deepEqual(result.toolCalls, []);
  assert.equal(result.finishReason, 'stop');
});
