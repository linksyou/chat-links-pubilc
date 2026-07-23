import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { BadGatewayException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmbeddingService } from './embedding.service';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('requests embeddings in configured batches', async () => {
  const batchSizes: number[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { input: string[] };
    batchSizes.push(body.input.length);
    return new Response(JSON.stringify({
      data: body.input.map(() => ({ embedding: Array.from({ length: 1024 }, () => 0.25) })),
    }), { status: 200 });
  };
  const service = new EmbeddingService(new ConfigService({
    AI_EMBEDDING_API_URL: 'https://example.test/embeddings',
    AI_EMBEDDING_API_KEY: 'secret',
    AI_EMBEDDING_BATCH_SIZE: '2',
  }));

  const embeddings = await service.embedTexts(['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(batchSizes, [2, 2, 1]);
  assert.equal(embeddings.length, 5);
});

test('rejects every embedding whose dimensions are not the configured 1024', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: [{ embedding: [1, 2, 3] }],
  }), { status: 200 });
  const service = new EmbeddingService(new ConfigService({
    AI_EMBEDDING_API_URL: 'https://example.test/embeddings',
    AI_EMBEDDING_API_KEY: 'secret',
    AI_EMBEDDING_DIMENSIONS: '1024',
  }));

  await assert.rejects(() => service.embedTexts(['text']), BadGatewayException);
});
