/**
 * Overdue/today-due classification oracles — owner-frame calendar logic on
 * the dashboard's most visible numbers. Exercised through the real hybrid
 * store in demo (in-memory) mode, so the test covers the production code
 * path rather than a copy.
 */
import { test } from 'node:test';
import assert from 'node:assert';

process.env.DEMO_BYPASS = '1';

import { hybridActionItems } from '../services/hybrid-action-items';
import { localTodayString } from '../services/local-date';

function isoDaysFromToday(n: number): string {
  const today = localTodayString();
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const UID = 'stats-test-user';

function baseItem(dueDate: string | null, status: 'pending' | 'completed' = 'pending') {
  return {
    title: 'probe',
    description: null,
    sender: 'test',
    chatName: null,
    priority: 'medium' as const,
    category: 'work' as const,
    tags: [] as string[],
    originalMessage: null,
    aiConfidence: null,
    completedAt: null,
    status,
    dueDate,
    dueTime: null,
    messageId: null,
    type: 'task' as const,
  };
}

test('overdue and today-due classify exactly on the owner-local calendar', async () => {
  await hybridActionItems.clearAll(UID);
  await hybridActionItems.add(baseItem(isoDaysFromToday(-1)), UID); // yesterday — overdue
  await hybridActionItems.add(baseItem(isoDaysFromToday(0)), UID);  // today — todayDue
  await hybridActionItems.add(baseItem(isoDaysFromToday(1)), UID);  // tomorrow — neither
  const stats = await hybridActionItems.getStats(UID);
  assert.equal(stats.overdue, 1, 'yesterday must count overdue');
  assert.equal(stats.todayDue, 1, 'today must count todayDue');
  await hybridActionItems.clearAll(UID);
});

test('completed items never count as overdue', async () => {
  await hybridActionItems.clearAll(UID);
  await hybridActionItems.add(baseItem(isoDaysFromToday(-3), 'completed'), UID);
  const stats = await hybridActionItems.getStats(UID);
  assert.equal(stats.overdue, 0);
  await hybridActionItems.clearAll(UID);
});

test('date-only strings with legacy full-ISO residue classify identically', async () => {
  await hybridActionItems.clearAll(UID);
  const yesterday = isoDaysFromToday(-1);
  await hybridActionItems.add(baseItem(`${yesterday}T23:59:59.000Z`), UID);
  const stats = await hybridActionItems.getStats(UID);
  assert.equal(stats.overdue, 1, 'slice(0,10) defense must hold');
  await hybridActionItems.clearAll(UID);
});

test('user isolation: stats never leak across users', async () => {
  await hybridActionItems.clearAll(UID);
  await hybridActionItems.clearAll('other-user');
  await hybridActionItems.add(baseItem(isoDaysFromToday(-1)), 'other-user');
  const stats = await hybridActionItems.getStats(UID);
  assert.equal(stats.total, 0, 'other user items must not appear');
  await hybridActionItems.clearAll('other-user');
});
