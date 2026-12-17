import test from 'node:test';
import assert from 'node:assert/strict';
import { nextRecurrenceDueDate, normalizeRecurrence } from '../services/recurrence';

test('normalizeRecurrence accepts only daily/weekly', () => {
  assert.equal(normalizeRecurrence('daily'), 'daily');
  assert.equal(normalizeRecurrence('weekly'), 'weekly');
  assert.equal(normalizeRecurrence('monthly'), null);
  assert.equal(normalizeRecurrence(''), null);
  assert.equal(normalizeRecurrence(null), null);
  assert.equal(normalizeRecurrence(undefined), null);
});

test('daily recurrence advances one day from the due date', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  assert.equal(nextRecurrenceDueDate('2026-12-15', 'daily', now), '2026-12-16');
  assert.equal(nextRecurrenceDueDate('2026-12-15', 'weekly', now), '2026-12-22');
});

test('completion long after the due date never spawns an overdue instance', () => {
  // Task due Monday completed the next Monday: a naive +1 interval lands in
  // the past; the roll-forward must produce a future date instead.
  const now = new Date('2026-12-14T10:00:00Z'); // Monday
  const next = nextRecurrenceDueDate('2026-12-07', 'daily', now);
  assert.ok(next > '2026-12-14', `next ${next} must be after today`);
  assert.equal(next, '2026-12-15');
});

test('weekly recurrence rolls forward in whole intervals', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  // due 2026-11-30 (Monday), weekly: occurrences Dec 7, Dec 14, Dec 21.
  // completing on Dec 14 must yield Dec 21, not the already-past Dec 14.
  assert.equal(nextRecurrenceDueDate('2026-11-30', 'weekly', now), '2026-12-21');
});

test('missing due date falls back to today', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  assert.equal(nextRecurrenceDueDate(null, 'daily', now), '2026-12-15');
  assert.equal(nextRecurrenceDueDate(undefined, 'weekly', now), '2026-12-21');
});

test('month and year boundaries advance correctly', () => {
  const now = new Date('2026-12-30T10:00:00Z');
  assert.equal(nextRecurrenceDueDate('2026-12-31', 'daily', now), '2027-01-01');
  assert.equal(nextRecurrenceDueDate('2026-12-30', 'weekly', now), '2027-01-06');
});

test('spawned instances link back to their parent completion', async () => {
  const { spawnNextRecurrence, despawnOnUncomplete } = await import('../services/recurrence-spawn');
  const { hybridActionItems } = await import('../services/hybrid-action-items');
  const userId = 'test-despawn-user';
  const parent: any = await hybridActionItems.add({
    messageId: null, title: 'Linked test task', description: null, priority: 'medium',
    category: 'other', dueDate: '2026-12-17', dueTime: null, recurrence: 'daily',
    tags: [], sender: 'Manual', chatName: null, originalMessage: 'x',
    aiConfidence: null, status: 'pending', completedAt: null,
  } as any, userId);
  const spawned = await spawnNextRecurrence({ ...parent, status: 'completed' }, userId);
  assert.equal(spawned?.spawnedFromId, parent.id);
  const removed = await despawnOnUncomplete(parent, userId);
  assert.ok(removed.includes(spawned.id));
  const after = await hybridActionItems.getAll({ status: 'pending', userId, limit: 200 });
  assert.ok(!(after?.data || []).some((i: any) => i.id === spawned.id));
});

test('despawn ignores non-recurring parents and foreign spawns', async () => {
  const { despawnOnUncomplete } = await import('../services/recurrence-spawn');
  assert.deepEqual(await despawnOnUncomplete({ id: 'x', recurrence: null }, 'nobody'), []);
});

test('no-due-date completion before 5:30am IST bases the next instance on the owner-local date', () => {
  // 2026-12-16T20:30Z is 02:00 IST on Dec 17. UTC date math would base the
  // next instance on Dec 16 — spawning tomorrow's task a day early and
  // misaligning the owner's actual calendar.
  const now = new Date('2026-12-16T20:30:00Z');
  assert.equal(nextRecurrenceDueDate(null, 'daily', now), '2026-12-18');
  assert.equal(nextRecurrenceDueDate(undefined, 'weekly', now), '2026-12-24');
});

test('the roll-forward comparison is owner-local too', () => {
  // Due Dec 16, completed 02:00 IST Dec 17 (20:30 UTC Dec 16): owner-local
  // today is Dec 17, so a daily roll from Dec 16 must land on a date after
  // Dec 17 — Dec 18 — even though UTC "today" is still Dec 16.
  const now = new Date('2026-12-16T20:30:00Z');
  assert.equal(nextRecurrenceDueDate('2026-12-16', 'daily', now), '2026-12-18');
});
