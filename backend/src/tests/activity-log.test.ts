/**
 * Activity log invariants: the ring buffer bound and — more importantly —
 * the stdout redaction contract. Hosted platform logs are a persistence
 * layer the owner does not control; private message content must never
 * reach it unless explicitly enabled.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { addLog, getRecentLogs, clearLogs } from '../services/activity-log';

function captureStdout(fn: () => void): string {
  const orig = console.log;
  let out = '';
  console.log = (...args: any[]) => { out += args.join(' ') + '\n'; };
  try { fn(); } finally { console.log = orig; }
  return out;
}

test('stdout redacts message details by default', () => {
  clearLogs();
  const out = captureStdout(() => {
    addLog('message', '📩', 'Amma: call the dentist tomorrow', 'sensitive body text here');
  });
  assert.ok(!out.includes('call the dentist'), 'title must not leak message content for type=message');
  assert.ok(!out.includes('sensitive body text'), 'details must be redacted');
  assert.ok(out.includes('redacted'), 'redaction marker present');
});

test('non-message types keep their titles but details stay redacted', () => {
  const out = captureStdout(() => {
    addLog('info', '📋', 'Server started', 'some private detail');
  });
  assert.ok(out.includes('Server started'), 'operational title is fine');
  assert.ok(!out.includes('some private detail'), 'details redacted');
});

test('ring buffer is bounded', () => {
  clearLogs();
  captureStdout(() => {
    for (let i = 0; i < 120; i++) addLog('info', '📋', `entry ${i}`);
  });
  const logs = getRecentLogs();
  assert.ok(logs.length <= 100, `bounded at 100, got ${logs.length}`);
  assert.equal(logs[0].title, 'entry 119', 'newest first');
});

test('entries carry iso timestamps and unique ids', () => {
  clearLogs();
  captureStdout(() => {
    addLog('info', '📋', 'a');
    addLog('info', '📋', 'b');
  });
  const [first, second] = getRecentLogs();
  assert.notEqual(first.id, second.id);
  assert.ok(!Number.isNaN(Date.parse(first.timestamp)));
});
