/**
 * Oracles for the recurrence spawn/despawn lifecycle (services/recurrence-spawn.ts).
 *
 * Why pinned: completing a recurring task spawns its next instance — the loop
 * that makes "water plants every week" a living series instead of a one-shot.
 * The subtle contracts: uncompleting and re-completing must NOT duplicate the
 * series; un-completing retracts the spawn ONLY if the user never edited it
 * (an edited spawn is the user's own data); and a spawn failure must never
 * fail the completion itself. A regression in any of these either duplicates
 * tasks invisibly or destroys user data.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnNextRecurrence, despawnOnUncomplete } from '../services/recurrence-spawn';
import { hybridActionItems } from '../services/hybrid-action-items';

function makeRecurring(userId: string, title: string) {
  return hybridActionItems.add({
    messageId: null,
    title,
    description: null,
    priority: 'medium',
    category: 'other',
    dueDate: null,
    dueTime: null,
    recurrence: 'weekly',
    tags: [],
    sender: 'Manual',
    chatName: null,
    originalMessage: title,
    aiConfidence: null,
    status: 'pending',
    completedAt: null,
  } as any, userId);
}

test('completing a recurring item spawns the next instance', async () => {
  const userId = `recur-spawn-${Date.now()}`;
  const item = await makeRecurring(userId, 'water the plants');
  const spawn = await spawnNextRecurrence(item, userId);
  assert.ok(spawn, 'spawn should be created');
  assert.equal(spawn.title, 'water the plants');
  assert.equal(spawn.recurrence, 'weekly');
  assert.equal(spawn.status, 'pending');
});

test('uncomplete/recomplete never duplicates the series', async () => {
  const userId = `recur-dupe-${Date.now()}`;
  const item = await makeRecurring(userId, 'duplicate guard probe');
  const first = await spawnNextRecurrence(item, userId);
  assert.ok(first);
  // Simulating re-completion: spawning again for the same item must be a no-op
  const second = await spawnNextRecurrence(item, userId);
  assert.equal(second, null, 'duplicate spawn must be suppressed');
});

test('non-recurring items never spawn', async () => {
  const userId = `recur-none-${Date.now()}`;
  const item = await hybridActionItems.add({
    messageId: null, title: 'one shot', description: null, priority: 'medium',
    category: 'other', dueDate: null, dueTime: null, recurrence: null,
    tags: [], sender: 'Manual', chatName: null, originalMessage: 'one shot',
    aiConfidence: null, status: 'pending', completedAt: null,
  } as any, userId);
  assert.equal(await spawnNextRecurrence(item, userId), null);
});

test('un-completing retracts an untouched spawn', async () => {
  const userId = `recur-despawn-${Date.now()}`;
  const item = await makeRecurring(userId, 'despawn probe');
  const spawn = await spawnNextRecurrence(item, userId);
  assert.ok(spawn);
  const removed = await despawnOnUncomplete(item, userId);
  assert.ok(removed.length >= 1, 'untouched spawn should be retracted');
  const pending = await hybridActionItems.getAll({ status: 'pending', userId });
  const stillThere = pending.data.find((c: any) => c.id === spawn.id);
  assert.equal(stillThere, undefined, 'spawn should be gone after despawn');
});

test('a user-edited spawn is NEVER retracted — it is the user\'s data now', async () => {
  const userId = `recur-edited-${Date.now()}`;
  const item = await makeRecurring(userId, 'edited spawn protection probe');
  const spawn = await spawnNextRecurrence(item, userId);
  assert.ok(spawn);
  // User edits the spawn — now it is their data, despawn must keep hands off
  await hybridActionItems.update(spawn.id, { title: 'user renamed this instance' }, userId);
  const removed = await despawnOnUncomplete(item, userId);
  assert.equal(removed.length, 0, 'edited spawn must not be retracted');
  const pending = await hybridActionItems.getAll({ status: 'pending', userId });
  assert.ok(pending.data.find((c: any) => c.id === spawn.id), 'edited spawn must survive');
});

test('independent same-title recurring tasks do not suppress each other', async () => {
  const userId = `recur-independent-${Date.now()}`;
  const title = `independent recurrence probe ${Date.now()}`;
  const first = await makeRecurring(userId, title);
  await makeRecurring(userId, title);
  const spawn = await spawnNextRecurrence({ ...first, status: 'completed' }, userId);
  assert.ok(spawn, 'an unrelated same-title task must not kill this series');
  assert.equal(spawn.spawnedFromId, first.id);
});

test('re-completion is suppressed by provenance even if the user renamed the spawn', async () => {
  const userId = `recur-renamed-${Date.now()}`;
  const item = await makeRecurring(userId, `renamed spawn probe ${Date.now()}`);
  const spawn = await spawnNextRecurrence(item, userId);
  assert.ok(spawn);
  await hybridActionItems.update(spawn.id, { title: 'user renamed this series instance' }, userId);
  const second = await spawnNextRecurrence(item, userId);
  assert.equal(second, null, 'a surviving edited spawn from this parent still suppresses duplicate re-completion');
});
