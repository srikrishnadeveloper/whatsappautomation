/**
 * SSE action-event isolation: events for one user must never reach another
 * user's stream — a privacy-critical contract in a multi-user system where
 * action items contain private message-derived content.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { addSseClient, removeSseClient, broadcastActionEvent } from '../services/action-events';

function fakeClient() {
  const writes: string[] = [];
  return {
    writes,
    write(data: string) { writes.push(data); return true; },
  } as any;
}

test('events reach only the owning user', () => {
  const alice = fakeClient();
  const bob = fakeClient();
  addSseClient('user-alice', alice);
  addSseClient('user-bob', bob);

  broadcastActionEvent('user-alice', 'item-created', { title: 'alice private task' });
  assert.equal(alice.writes.length, 1);
  assert.equal(bob.writes.length, 0, 'cross-user leak');
  assert.ok(alice.writes[0].includes('alice private task'));

  broadcastActionEvent('user-bob', 'item-created', { title: 'bob secret' });
  assert.equal(alice.writes.length, 1, 'alice must not receive bob events');
  assert.equal(bob.writes.length, 1);

  removeSseClient('user-alice', alice);
  removeSseClient('user-bob', bob);
});

test('removed clients stop receiving events', () => {
  const c = fakeClient();
  addSseClient('user-x', c);
  removeSseClient('user-x', c);
  broadcastActionEvent('user-x', 'item-updated', {});
  assert.equal(c.writes.length, 0);
});

test('events without a userId are dropped, never broadcast to everyone', () => {
  const c = fakeClient();
  addSseClient('user-y', c);
  broadcastActionEvent(undefined, 'item-created', { title: 'orphan' });
  assert.equal(c.writes.length, 0, 'undefined-user events must not fan out');
  removeSseClient('user-y', c);
});

test('a dead client is evicted without killing delivery to others', () => {
  const dead = {
    write() { throw new Error('socket closed'); },
  } as any;
  const alive = fakeClient();
  addSseClient('user-z', dead);
  addSseClient('user-z', alive);
  broadcastActionEvent('user-z', 'item-created', { ok: true });
  assert.equal(alive.writes.length, 1, 'live client still receives despite dead sibling');
  removeSseClient('user-z', alive);
});
