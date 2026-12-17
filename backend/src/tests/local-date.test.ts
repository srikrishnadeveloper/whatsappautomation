import test from 'node:test';
import assert from 'node:assert/strict';
import { localDateString, localTodayString, ownerLocalDate } from '../services/local-date';
import { buildContinuousSeries } from '../services/timeline-series';

// 23:30 UTC is already tomorrow in IST (+330) — the boundary case the UTC
// bucketing got wrong: late-evening messages charted as the wrong day and
// morning tasks looked not-yet-due.
test('localDateString shifts instants into the owner-local calendar day', () => {
  assert.equal(localDateString('2026-12-17T23:30:00.000Z'), '2026-12-18');
  assert.equal(localDateString('2026-12-17T18:00:00.000Z'), '2026-12-17');
});

test('localTodayString agrees with ownerLocalDate for today', () => {
  assert.equal(localTodayString(), ownerLocalDate(0));
});

test('series end date is the local calendar day, not UTC', () => {
  // 23:30 UTC on the 17th is already the 18th in IST — the series must end
  // on the 18th so today's messages land in the final bar.
  const series = buildContinuousSeries({}, 7, new Date('2026-12-17T23:30:00.000Z'));
  assert.equal(series[series.length - 1].date, '2026-12-18');
});
