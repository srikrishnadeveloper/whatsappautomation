/**
 * Oracles for the demo-dataset date arithmetic (services/demo-data.ts).
 *
 * Why pinned: the demo front door seeds tasks "due today" and messages "from
 * this morning" — the reviewer's first impression. The original implementation
 * sliced UTC dates, so during 19:00–24:00 server time (00:30–05:30 IST — the
 * exact hours the owner demos at night) every "today" seed carried YESTERDAY's
 * date and the urgency classification misled the reviewer. These contracts pin
 * owner-local alignment so the regression can never return.
 */
process.env.DEMO_BYPASS = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import { seedDemoData } from '../services/demo-data';
import { hybridActionItems } from '../services/hybrid-action-items';
import { localTodayString, localDateString } from '../services/local-date';

test('seeded due-today tasks exactly match owner-local today', async () => {
  const userId = `demo-oracle-${Date.now()}`;
  await seedDemoData(userId);
  const items = await hybridActionItems.getAll({ userId });
  const today = localTodayString();
  const dueToday = items.data.filter((i: any) => i.dueDate && localDateString(new Date(i.dueDate).getTime()) === today || i.dueDate === today);
  assert.ok(dueToday.length > 0, 'demo must seed at least one task due owner-local today');
});

test('seeded messages include owner-local-today evidence', async () => {
  const userId = `demo-oracle-msg-${Date.now()}`;
  await seedDemoData(userId);
  const { hybridMessageStore } = await import('../services/hybrid-message-store');
  const messages = await hybridMessageStore.getAll({ limit: 100, userId });
  const today = localTodayString();
  const todays = messages.data.filter((m: any) => {
    const ts = m.timestamp || m.created_at;
    return ts && localDateString(new Date(ts).getTime()) === today;
  });
  assert.ok(todays.length > 0, 'demo must seed messages dated owner-local today (freshness contract)');
});
