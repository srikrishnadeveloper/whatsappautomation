import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContinuousSeries } from '../services/timeline-series';

const NOW = new Date('2026-12-17T15:00:00.000Z');

test('returns exactly `days` entries ending today (UTC)', () => {
  const series = buildContinuousSeries({}, 7, NOW);
  assert.equal(series.length, 7);
  assert.equal(series[series.length - 1].date, '2026-12-17');
  assert.equal(series[0].date, '2026-12-11');
});

test('zero-fills days with no messages instead of omitting them', () => {
  const timeline = {
    '2026-12-15': { total: 3, work: 2, study: 1, ignore: 0 },
  };
  const series = buildContinuousSeries(timeline, 7, NOW);
  const zeroDays = series.filter(d => d.total === 0);
  assert.equal(zeroDays.length, 6, 'every day except the 15th must be a present zero bar');
  const filled = series.find(d => d.date === '2026-12-15');
  assert.deepEqual(filled, { date: '2026-12-15', total: 3, work: 2, study: 1, ignore: 0 });
});

test('dates are consecutive with no gaps or duplicates', () => {
  const series = buildContinuousSeries({}, 30, NOW);
  assert.equal(series.length, 30);
  for (let i = 1; i < series.length; i++) {
    const prev = new Date(series[i - 1].date + 'T00:00:00.000Z').getTime();
    const curr = new Date(series[i].date + 'T00:00:00.000Z').getTime();
    assert.equal(curr - prev, 86400000, `gap between ${series[i - 1].date} and ${series[i].date}`);
  }
});

test('clamps out-of-range spans', () => {
  assert.equal(buildContinuousSeries({}, 1, NOW).length, 1);
  assert.equal(buildContinuousSeries({}, 365, NOW).length, 90);
  // nonsense input falls back to the 7-day default, matching the route contract
  assert.equal(buildContinuousSeries({}, NaN, NOW).length, 7);
});

test('ignores timeline entries outside the requested window', () => {
  const timeline = {
    '2020-01-01': { total: 9, work: 9, study: 0, ignore: 0 },
  };
  const series = buildContinuousSeries(timeline, 7, NOW);
  assert.ok(series.every(d => d.total === 0));
});
