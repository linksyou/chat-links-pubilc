import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { ChunkingService } from './chunking.service';

test('chunks pages without destroying paragraph boundaries and retains metadata', () => {
  const service = new ChunkingService(new ConfigService({ RAG_CHUNK_SIZE: '32', RAG_CHUNK_OVERLAP: '4' }));
  const chunks = service.chunk([
    { pageNumber: 1, text: 'First paragraph.\n\nSecond paragraph has more text.' },
    { pageNumber: 2, text: 'Page two text.' },
  ], 'Guide');

  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].pageStart, 1);
  assert.equal(chunks[0].pageEnd, 1);
  assert.equal(chunks.at(-1)?.pageStart, 2);
  assert.equal(chunks.at(-1)?.sectionTitle, 'Guide');
  assert.deepEqual(chunks.map((chunk) => chunk.chunkIndex), chunks.map((_, index) => index));
  assert.ok(chunks.some((chunk) => chunk.content.includes('First paragraph.')));
});
