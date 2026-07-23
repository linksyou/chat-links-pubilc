import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatKnowledgeCitation } from './knowledge-citation';

test('formats a single-page knowledge citation', () => {
  assert.equal(
    formatKnowledgeCitation({ title: '产品手册', pageStart: 3, pageEnd: 3 }),
    '产品手册，第 3 页',
  );
});

test('formats a cross-page knowledge citation as a range', () => {
  assert.equal(
    formatKnowledgeCitation({ title: '产品手册', pageStart: 3, pageEnd: 5 }),
    '产品手册，第 3-5 页',
  );
});

test('falls back to the document title when page metadata is unavailable', () => {
  assert.equal(
    formatKnowledgeCitation({ title: '纯文本文档', pageStart: null, pageEnd: null }),
    '纯文本文档',
  );
});
