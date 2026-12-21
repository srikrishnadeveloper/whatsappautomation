import test from 'node:test';
import assert from 'node:assert/strict';
import { detectDateQuery } from '../services/ai-chat';

// The chat pipeline tells the model "today" in owner-local time but used to
// filter messages in server-local (UTC) time — two truths in one query. These
// tests pin the owner-local boundaries: with IST (+330), an owner-local day
// runs 18:30 UTC to 18:30 UTC.

// node:test mock timers — freeze "now" at a boundary-sensitive instant.
function atTime(iso: string, fn: () => void) {
  const RealDate = Date;
  const fixed = new Date(iso).getTime();
  // @ts-ignore minimal date freeze
  globalThis.Date = class extends RealDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(fixed);
      // @ts-ignore
      else super(...args);
    }
    static now() { return fixed; }
  };
  try { fn(); } finally { globalThis.Date = RealDate; }
}

test('today at 01:30 IST means the NEW day, bounded 18:30-18:30 UTC', () => {
  // 2026-12-21T20:00:00Z is 2026-12-22 01:30 in IST
  atTime('2026-12-21T20:00:00.000Z', () => {
    const r = detectDateQuery('what happened today');
    assert.ok(r, 'range found');
    assert.equal(r!.dateFrom, '2026-12-21T18:30:00.000Z');
    assert.equal(r!.dateTo, '2026-12-22T18:29:59.999Z');
  });
});

test('today at 04:00 IST (still yesterday in UTC) uses the IST day', () => {
  // 2026-12-21T22:30:00Z is 2026-12-22 04:00 IST — UTC date is still the 21st,
  // which is exactly the boundary case the UTC implementation got wrong.
  atTime('2026-12-21T22:30:00.000Z', () => {
    const r = detectDateQuery('today');
    assert.equal(r!.dateFrom, '2026-12-21T18:30:00.000Z');
  });
});

test('yesterday is exactly the day before today', () => {
  atTime('2026-12-21T20:00:00.000Z', () => {
    const r = detectDateQuery('yesterday');
    assert.equal(r!.dateFrom, '2026-12-20T18:30:00.000Z');
    assert.equal(r!.dateTo, '2026-12-21T18:29:59.999Z');
  });
});

test('this week starts sunday owner-local and ends end-of-today', () => {
  atTime('2026-12-21T20:00:00.000Z', () => {
    const r = detectDateQuery('this week');
    assert.ok(r);
    const from = new Date(r!.dateFrom);
    // must be a sunday in owner-local terms: sunday 18:30 UTC start
    assert.equal(from.getUTCDay() === 0 || from.getUTCDay() === 6, true);
    assert.ok(from.toISOString().endsWith('T18:30:00.000Z'));
  });
});

test('this month starts on the 1st owner-local', () => {
  atTime('2026-12-15T10:00:00.000Z', () => {
    const r = detectDateQuery('this month');
    // december 1 IST starts november 30 18:30 UTC
    assert.equal(r!.dateFrom, '2026-11-30T18:30:00.000Z');
  });
});

test('month boundary arithmetic does not corrupt across months', () => {
  // jan 1 IST — yesterday must be dec 31, not jan 0 or dec 32
  atTime('2026-12-31T19:00:00.000Z', () => { // = 2027-01-01 00:30 IST
    const r = detectDateQuery('yesterday');
    assert.equal(r!.dateFrom, '2026-12-30T18:30:00.000Z');
    assert.equal(r!.dateTo, '2026-12-31T18:29:59.999Z');
  });
});

test('last N days spans n+1 calendar days inclusive of today', () => {
  atTime('2026-12-21T20:00:00.000Z', () => {
    const r = detectDateQuery('last 3 days');
    const spanMs = new Date(r!.dateTo).getTime() - new Date(r!.dateFrom).getTime();
    const days = (spanMs + 1) / (24 * 3600 * 1000);
    assert.equal(days, 4);
  });
});

test('no date words means no range', () => {
  assert.equal(detectDateQuery('what did kumar say about the project'), null);
});
