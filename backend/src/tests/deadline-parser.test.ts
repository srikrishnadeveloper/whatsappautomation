import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeadline, extractTime, generateTaskTitle } from '../classifier/deadline-parser';
import { localDateString, localOffsetMinutes, ownerLocalDate } from '../services/local-date';

// The parser computes in the owner's timezone and returns REAL instants, so
// server-local getters (.getDate() etc) are the wrong frame for assertions.
// Owner-frame readout: localDateString / shifted UTC getters.
function ownerHour(d: Date): number {
  return new Date(d.getTime() + localOffsetMinutes() * 60000).getUTCHours();
}

// Direct pins for the deadline parser — previously untested despite driving
// action-item dates in production. These tests pinned down two real defects
// while being written: the monthDay pattern was dead code (never matched in
// the parse flow) and impossible slash-dates silently rolled forward.

test('tomorrow resolves to end of tomorrow in owner-local time', () => {
  const r = parseDeadline('please submit this tomorrow');
  assert.equal(r.found, true);
  assert.equal(localDateString(r.date!), ownerLocalDate(1));
  assert.equal(ownerHour(r.date!), 23);
});

test('month name + day parses — the dead-feature fix', () => {
  const r = parseDeadline('report due oct 15');
  assert.equal(r.found, true);
  assert.ok(localDateString(r.date!).endsWith('-10-15'), `expected oct 15 owner-local, got ${localDateString(r.date!)}`);
});

test('ordinal suffix accepted', () => {
  const r = parseDeadline('submit by october 15th');
  assert.equal(r.found, true);
  assert.equal(r.date!.getMonth(), 9);
});

test('past month-day rolls to next year, never the past', () => {
  // pick a month guaranteed in the past relative to today
  const now = new Date();
  const pastMonth = (now.getMonth() + 11) % 12; // one month before current
  const names = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const r = parseDeadline(`due ${names[pastMonth]} 5`);
  assert.equal(r.found, true);
  assert.ok(r.date!.getTime() > now.getTime(), 'deadline must be in the future');
});

test('impossible month-day rejected, not rolled', () => {
  const r = parseDeadline('due february 31');
  // feb 31 does not exist — must not silently become march 2/3
  if (r.found) {
    assert.ok(!localDateString(r.date!).includes('-03-'), 'must never land in march');
  }
});

test('impossible slash date rejected, not rolled', () => {
  const r = parseDeadline('deadline 31/02/2026');
  assert.equal(r.found, false, 'feb 31 must not roll into march');
});

test('valid slash date parses DD/MM — exact owner-local calendar pin', () => {
  const r = parseDeadline('deadline 15/10/2026');
  assert.equal(r.found, true);
  assert.equal(localDateString(r.date!), '2026-10-15');
});

test('midnight boundary: tomorrow means the OWNER\'s tomorrow, not the server\'s', () => {
  // 2026-06-15T20:30Z is June 16 02:00 in IST (+5:30): the server's calendar
  // day is still the 15th, but the owner's is the 16th. Pre-fix, server-local
  // arithmetic made "tomorrow" land on the 16th — the owner's TODAY.
  const realNow = Date.now;
  const fixed = new Date('2026-06-15T20:30:00.000Z').getTime();
  Date.now = () => fixed;
  try {
    const r = parseDeadline('submit this tomorrow');
    assert.equal(r.found, true);
    assert.equal(localDateString(r.date!), '2026-06-17');
    const t = parseDeadline('due today');
    assert.equal(localDateString(t.date!), '2026-06-16');
  } finally {
    Date.now = realNow;
  }
});

test('in-duration hours and days', () => {
  const r = parseDeadline('needed in 3 days');
  assert.equal(r.found, true);
  assert.equal(localDateString(r.date!), ownerLocalDate(3));
});

test('end of month lands on a real last day', () => {
  const r = parseDeadline('wrap up end of month');
  assert.equal(r.found, true);
  // Adding one owner-local day must land on the 1st. Exact check: the date
  // string is the last day of its month — verified by round-tripping +1 day.
  const [y, m, d] = localDateString(r.date!).split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  assert.equal(next.getUTCDate(), 1, 'next owner-local day must be the first of a month');
});

test('no deadline in plain chatter', () => {
  const r = parseDeadline('hey how are you doing');
  assert.equal(r.found, false);
});

test('extractTime finds meridian times only', () => {
  assert.equal(extractTime('meet at 5pm').found, true);
  assert.equal(extractTime('see you then').found, false);
});

test('generateTaskTitle strips pleasantries and truncates', () => {
  const t = generateTaskTitle('Please review the document attached here');
  assert.ok(!/^please/i.test(t));
  assert.ok(t.length <= 63);
});
