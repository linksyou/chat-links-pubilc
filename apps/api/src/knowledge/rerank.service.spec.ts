import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { RerankService } from './rerank.service';

test('calls DashScope rerank with configured URL, key, model, and document indexes', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  globalThis.fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        output: {
          results: [
            { index: 1, relevance_score: 0.92 },
            { index: 0, relevance_score: 0.44 },
          ],
        },
      }),
      { status: 200 },
    );
  };

  try {
    const service = new RerankService(
      new ConfigService({
        AI_RERANK_API_URL: 'https://example.test/rerank/',
        AI_RERANK_API_KEY: 'secret-key',
        AI_RERANK_MODEL: 'custom-rerank',
        AI_RERANK_TIMEOUT_MS: '3210',
      }),
    );
    const results = await service.rerank('query', ['document zero', 'document one']);

    assert.equal(capturedUrl, 'https://example.test/rerank');
    assert.equal((capturedInit?.headers as Record<string, string>).Authorization, 'Bearer secret-key');
    assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
      model: 'custom-rerank',
      input: { query: 'query', documents: ['document zero', 'document one'] },
      parameters: { return_documents: false, top_n: 2 },
    });
    assert.deepEqual(results, [
      { index: 1, score: 0.92 },
      { index: 0, score: 0.44 },
    ]);
    assert.deepEqual(service.configuration, { model: 'custom-rerank', timeoutMs: 3210 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects malformed rerank indexes so retrieval can degrade safely', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ output: { results: [{ index: 'bad', relevance_score: 0.8 }] } }));

  try {
    const service = new RerankService(
      new ConfigService({ AI_RERANK_API_KEY: 'secret-key' }),
    );
    await assert.rejects(() => service.rerank('query', ['document']), /invalid result/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('uses DashScope defaults and the shared API key when rerank settings are empty', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let authorization = '';
  globalThis.fetch = async (input, init) => {
    capturedUrl = String(input);
    authorization = (init?.headers as Record<string, string>).Authorization;
    return new Response(JSON.stringify({ output: { results: [{ index: 0, relevance_score: 0.8 }] } }));
  };

  try {
    const service = new RerankService(
      new ConfigService({
        AI_RERANK_API_URL: '',
        AI_RERANK_API_KEY: '',
        AI_RERANK_MODEL: '',
        AI_API_URL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        AI_API_KEY: 'shared-key',
      }),
    );
    await service.rerank('query', ['document']);

    assert.equal(
      capturedUrl,
      'https://dashscope.aliyuncs.com/api/v1/services/rerank/text-rerank/text-rerank',
    );
    assert.equal(authorization, 'Bearer shared-key');
    assert.deepEqual(service.configuration, { model: 'gte-rerank-v2', timeoutMs: 10_000 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('does not send the shared chat key to a rerank provider on another host', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response('{}');
  };

  try {
    const service = new RerankService(
      new ConfigService({
        AI_API_URL: 'https://api.openai.example/v1',
        AI_API_KEY: 'chat-provider-key',
        AI_RERANK_API_URL:
          'https://dashscope.aliyuncs.com/api/v1/services/rerank/text-rerank/text-rerank',
        AI_RERANK_API_KEY: '',
      }),
    );

    await assert.rejects(() => service.rerank('query', ['document']), /not configured/);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
