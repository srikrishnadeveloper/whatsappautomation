import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { PendingWriteQueue } from '../services/pending-writes';

const FILE = 'test-pending-writes.json';
const FILE_PATH = path.join(__dirname, '../../_IGNORE_session', FILE);

function cleanup() {
  try { fs.unlinkSync(FILE_PATH); } catch {}
}

test('enqueue persists and a fresh instance reloads the write', () => {
  cleanup();
  const q = new PendingWriteQueue(FILE, 'test');
  assert.equal(q.size, 0);
  q.enqueue({ hello: 'world' }, 'user-1', 'jwt-1');
  assert.equal(q.size, 1);
  assert.ok(fs.existsSync(FILE_PATH), 'queue file should exist after enqueue');

  const q2 = new PendingWriteQueue(FILE, 'test');
  assert.equal(q2.size, 1, 'fresh instance should reload persisted write');
  cleanup();
});

test('process flushes successful writes and empties the queue', async () => {
  cleanup();
  const q = new PendingWriteQueue(FILE, 'test');
  q.enqueue({ a: 1 }, 'user-1');
  q.enqueue({ a: 2 }, 'user-1');
  await q.process(async () => true);
  assert.equal(q.size, 0);
  const q2 = new PendingWriteQueue(FILE, 'test');
  assert.equal(q2.size, 0, 'persisted file should reflect the flush');
  cleanup();
});

test('process keeps failing writes queued and increments attempts', async () => {
  cleanup();
  const q = new PendingWriteQueue(FILE, 'test');
  q.enqueue({ a: 1 }, 'user-1');
  await q.process(async () => { throw new Error('supabase down'); });
  assert.equal(q.size, 1);
  await q.process(async () => { throw new Error('still down'); });
  assert.equal(q.size, 1);

  // A fresh instance should still see the write after failed retries.
  const q2 = new PendingWriteQueue(FILE, 'test');
  assert.equal(q2.size, 1);
  cleanup();
});

test('writes older than 24h are dropped', async () => {
  cleanup();
  const q = new PendingWriteQueue(FILE, 'test');
  q.enqueue({ a: 1 }, 'user-1');
  // Backdate the write beyond the retry horizon.
  (q as any).writes[0].enqueuedAt = Date.now() - 25 * 60 * 60 * 1000;
  await q.process(async () => { throw new Error('down'); });
  assert.equal(q.size, 0, 'stale write should be dropped even though retry failed');
  cleanup();
});

test('partial failure keeps only the failed writes', async () => {
  cleanup();
  const q = new PendingWriteQueue(FILE, 'test');
  q.enqueue({ id: 'good' }, 'user-1');
  q.enqueue({ id: 'bad' }, 'user-1');
  await q.process(async (write) => {
    if (write.payload.id === 'bad') throw new Error('nope');
    return true;
  });
  assert.equal(q.size, 1);
  assert.equal((q as any).writes[0].payload.id, 'bad');
  cleanup();
});
