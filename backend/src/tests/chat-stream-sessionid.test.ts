/**
 * Regression pin: `sessionId: ''` must mean "new session" on the stream
 * endpoint. The validation once ran AFTER flushHeaders(), so the honest
 * 400 rejection itself crashed with "Cannot set headers after they are
 * sent" — the error path destroyed itself and every client sending an
 * empty string got a broken stream. The normalization now happens before
 * the SSE headers, and validation before flush.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', '..', 'src', 'routes', 'chat.ts'), 'utf8');

test('stream endpoint normalizes empty sessionId before validation', () => {
  const streamStart = src.indexOf("router.post('/stream'");
  assert.ok(streamStart > 0, 'stream route must exist');
  const streamBody = src.slice(streamStart, streamStart + 4000);
  const normalizeIdx = streamBody.indexOf("sessionId === ''");
  const flushIdx = streamBody.indexOf('res.flushHeaders()');
  assert.ok(normalizeIdx > 0, 'empty-string normalization must exist in the stream handler');
  assert.ok(flushIdx > 0, 'flushHeaders must exist');
  assert.ok(normalizeIdx < flushIdx, 'normalization must precede flushHeaders — otherwise the validation crash returns');
});

test('no validation runs after flushHeaders in the stream handler', () => {
  const streamStart = src.indexOf("router.post('/stream'");
  const streamBody = src.slice(streamStart, streamStart + 6000);
  const flushIdx = streamBody.indexOf('res.flushHeaders()');
  const afterFlush = streamBody.slice(flushIdx);
  assert.ok(
    !afterFlush.includes('Invalid sessionId'),
    'any post-flush validation resuscitates the headers-after-sent crash'
  );
});
