import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { ClientToolBrokerService, ClientToolExecutionError } from './client-tool-broker.service';

test('resumes a pending client tool call only for its owner', async () => {
  const broker = new ClientToolBrokerService(new ConfigService({ CLIENT_TOOL_TIMEOUT_MS: '1000' }));
  const waiting = broker.waitForResult('user-a', 'run-1', 'call-1', new AbortController().signal);

  assert.throws(
    () => broker.complete('user-b', 'run-1', 'call-1', { ok: true, output: 'stolen' }),
    /not found/i,
  );
  assert.deepEqual(
    broker.complete('user-a', 'run-1', 'call-1', { ok: true, output: { changed: true } }),
    { accepted: true },
  );
  assert.deepEqual(await waiting, { ok: true, output: { changed: true } });
});

test('times out and aborts pending client tool calls', async () => {
  const broker = new ClientToolBrokerService(new ConfigService({ CLIENT_TOOL_TIMEOUT_MS: '5' }));
  await assert.rejects(
    broker.waitForResult('user-a', 'run-timeout', 'call-timeout', new AbortController().signal),
    (error: unknown) => error instanceof ClientToolExecutionError && error.code === 'CLIENT_TOOL_TIMEOUT',
  );

  const controller = new AbortController();
  const waiting = broker.waitForResult('user-a', 'run-abort', 'call-abort', controller.signal);
  controller.abort(new DOMException('Stopped', 'AbortError'));
  await assert.rejects(
    waiting,
    (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
  );
});

test('rejects oversized client results without consuming the pending call', async () => {
  const broker = new ClientToolBrokerService(new ConfigService({
    CLIENT_TOOL_TIMEOUT_MS: '1000',
    CLIENT_TOOL_MAX_RESULT_BYTES: '32',
  }));
  const controller = new AbortController();
  const waiting = broker.waitForResult('user-a', 'run-size', 'call-size', controller.signal);
  assert.throws(
    () => broker.complete('user-a', 'run-size', 'call-size', { ok: true, output: 'x'.repeat(100) }),
    /too large/i,
  );
  broker.complete('user-a', 'run-size', 'call-size', { ok: true, output: 'ok' });
  assert.deepEqual(await waiting, { ok: true, output: 'ok' });
});
