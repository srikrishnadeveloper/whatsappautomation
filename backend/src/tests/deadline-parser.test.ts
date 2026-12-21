import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeadline, extractTime, generateTaskTitle } from '../classifier/deadline-parser';

// Direct pins for the deadline parser — previously untested despite driving
// action-item dates in production. These tests pinned down two real defects
// while being written: the monthDay pattern was dead code (never matched in
// the parse flow) and impossible slash-dates silently rolled forward.

test('tomorrow resolves to end of tomorrow', () => {
  const r = parseDeadline('please submit this tomorrow');
  assert.equal(r.found, true);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  assert.equal(r.date!.getDate(), tomorrow.getDate());
  assert.equal(r.date!.getHours(), 23);
});

test('month name + day parses — the dead-feature fix', () => {
  const r = parseDeadline('report due oct 15');
  assert.equal(r.found, true);
  assert.equal(r.date!.getMonth(), 9); // october
  assert.equal(r.date!.getDate(), 15);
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
    assert.notEqual(r.date!.getMonth(), 2, 'must never land in march');
  }
});

test('impossible slash date rejected, not rolled', () => {
  const r = parseDeadline('deadline 31/02/2026');
  assert.equal(r.found, false, 'feb 31 must not roll into march');
});

test('valid slash date parses DD/MM', () => {
  const r = parseDeadline('deadline 15/10/2026');
  assert.equal(r.found, true);
  assert.equal(r.date!.getFullYear(), 2026);
  assert.equal(r.date!.getMonth(), 9);
  assert.equal(r.date!.getDate(), 15);
});

test('in-duration hours and days', () => {
  const r = parseDeadline('needed in 3 days');
  assert.equal(r.found, true);
  const expected = new Date();
  expected.setDate(expected.getDate() + 3);
  assert.equal(r.date!.getDate(), expected.getDate());
});

test('end of month lands on a real last day', () => {
  const r = parseDeadline('wrap up end of month');
  assert.equal(r.found, true);
  const probe = new Date(r.date!);
  probe.setDate(probe.getDate() + 1);
  assert.equal(probe.getDate(), 1, 'next day must be the first of a month');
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
