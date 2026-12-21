/**
 * Narrative summary oracles — pinned against regressions of the owner-frame
 * date-labeling fix. The "Today" label must compare owner-local calendar
 * days, never server-local renderings of the day-start instant.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { generateNarrativeSummary } from '../services/daily-summary';
import { localDayRangeUtc, localTodayString } from '../services/local-date';

function narrativeFor(dayStr: string, overrides: Record<string, unknown> = {}) {
  // Build the date input exactly the way buildDailySummary does: the UTC
  // instant of the owner-local day's start.
  const { startMs } = localDayRangeUtc(dayStr);
  return generateNarrativeSummary({
    messageCount: 4,
    senders: ['Amma', 'Kumar'],
    categories: { family: 2, work: 2 },
    completedTasks: 0,
    createdTasks: 0,
    urgentMessages: 0,
    date: new Date(startMs).toISOString(),
    ...overrides,
  });
}

test('today is labeled "Today" — the owner-frame fix pin', () => {
  const today = localTodayString();
  const out = narrativeFor(today);
  assert.ok(out.startsWith('Today,'), `expected Today prefix, got: ${out.slice(0, 60)}`);
});

test('a past day is labeled with its weekday and date, not "Today"', () => {
  const out = narrativeFor('2026-06-10');
  assert.ok(out.startsWith('On '), `expected "On ..." prefix, got: ${out.slice(0, 60)}`);
  assert.ok(out.includes('June'), 'month name present');
  assert.ok(!out.startsWith('Today'), 'must not read Today');
});

test('the IST-midnight trap: owner-local day start is a UTC-evening instant, yet still labels correctly', () => {
  // localDayRangeUtc('2026-06-15').startMs is 2026-06-14T18:30:00Z for IST —
  // a server-local reading would call it the 14th. The label must be the 15th.
  const out = narrativeFor('2026-06-15');
  assert.ok(out.includes('15'), `expected day 15 in label, got: ${out.slice(0, 80)}`);
});

test('quiet day narrative', () => {
  const { startMs } = localDayRangeUtc('2026-06-10');
  const out = generateNarrativeSummary({
    messageCount: 0, senders: [], categories: {}, completedTasks: 0,
    createdTasks: 0, urgentMessages: 0, date: new Date(startMs).toISOString(),
  });
  assert.equal(out, 'It was a quiet day with no messages received.');
});

test('singular message and person grammar', () => {
  const { startMs } = localDayRangeUtc('2026-06-10');
  const out = generateNarrativeSummary({
    messageCount: 1, senders: ['Amma'], categories: {}, completedTasks: 0,
    createdTasks: 0, urgentMessages: 0, date: new Date(startMs).toISOString(),
  });
  assert.ok(out.includes('you received 1 message from Amma.'), out.slice(0, 90));
});

test('dominant category percentage appears only above 30%', () => {
  const dominant = narrativeFor('2026-06-10', { categories: { work: 3, family: 1 }, messageCount: 4 });
  assert.ok(dominant.includes('75%'), dominant.slice(0, 200));
  const balanced = narrativeFor('2026-06-10', { categories: { work: 3, family: 3, friends: 2, other: 2 }, messageCount: 10 });
  assert.ok(balanced.includes('well-balanced'), balanced.slice(0, 200));
});

test('task grammar singulars', () => {
  const out = narrativeFor('2026-06-10', { completedTasks: 1, createdTasks: 1 });
  assert.ok(out.includes('You completed 1 task and created 1 new one.'), out.slice(0, 260));
});

test('urgent-only closing avoids the empty praise', () => {
  const urgent = narrativeFor('2026-06-10', { urgentMessages: 2, completedTasks: 0 });
  assert.ok(urgent.includes('Stay focused on those priorities!'), urgent.slice(-90));
  const calm = narrativeFor('2026-06-10', { urgentMessages: 0 });
  assert.ok(calm.includes('Great work staying on top of things!'), calm.slice(-90));
});
