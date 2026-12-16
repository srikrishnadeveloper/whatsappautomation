import test from 'node:test';
import assert from 'node:assert/strict';
import { composeDigest, inDigestWindow } from '../services/digest-scheduler';

test('composeDigest stays silent when nothing is due — silence beats noise', () => {
  assert.equal(composeDigest([], '2026-12-17'), null);
  assert.equal(composeDigest([
    { title: 'Future task', dueDate: '2026-12-20' },
    { title: 'Undated task', dueDate: null },
  ], '2026-12-17'), null);
});

test('composeDigest lists due-today tasks', () => {
  const out = composeDigest([
    { title: 'Submit report', dueDate: '2026-12-17' },
    { title: 'Future', dueDate: '2026-12-25' },
  ], '2026-12-17');
  assert.ok(out);
  assert.match(out!, /Due today \(1\)/);
  assert.match(out!, /Submit report/);
  assert.ok(!out!.includes('Future task'));
});

test('composeDigest flags overdue separately', () => {
  const out = composeDigest([
    { title: 'Old task', dueDate: '2026-12-10' },
  ], '2026-12-17');
  assert.match(out!, /Overdue \(1\)/);
  assert.match(out!, /2026-12-10/);
});

test('composeDigest caps long lists instead of wall-of-text spam', () => {
  const items = Array.from({ length: 9 }, (_, i) => ({ title: `Task ${i}`, dueDate: '2026-12-17' }));
  const out = composeDigest(items, '2026-12-17')!;
  assert.match(out, /and 4 more/);
  assert.ok(!out.includes('Task 8'));
});

test('digest includes command hint so users discover the loop', () => {
  const out = composeDigest([{ title: 'X', dueDate: '2026-12-17' }], '2026-12-17')!;
  assert.match(out, /done <task name>/);
});


test('inDigestWindow bounds the morning to [8, 12)', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 0, 15, h, 0, 0));
  assert.equal(inDigestWindow(at(7)), false);
  assert.equal(inDigestWindow(at(8)), true);
  assert.equal(inDigestWindow(at(11)), true);
  assert.equal(inDigestWindow(at(12)), false);
  assert.equal(inDigestWindow(at(21)), false); // the 9pm-restart case
});
