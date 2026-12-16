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
