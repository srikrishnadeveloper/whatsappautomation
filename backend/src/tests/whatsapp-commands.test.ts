import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, matchTask, formatTaskList, isSelfChat, helpText } from '../services/whatsapp-commands';

test('parseCommand recognizes list commands', () => {
  assert.equal(parseCommand('tasks').kind, 'list');
  assert.equal(parseCommand('Tasks').kind, 'list');
  assert.equal(parseCommand('list').kind, 'list');
  assert.equal(parseCommand('todo').kind, 'list');
});

test('parseCommand recognizes help', () => {
  assert.equal(parseCommand('help').kind, 'help');
  assert.equal(parseCommand('commands').kind, 'help');
});

test('parseCommand extracts done query preserving original case', () => {
  const parsed = parseCommand('done Submit Report');
  assert.equal(parsed.kind, 'done');
  assert.equal(parsed.query, 'Submit Report');
});

test('parseCommand ignores non-commands and oversize input', () => {
  assert.equal(parseCommand('remember to buy milk').kind, null);
  assert.equal(parseCommand('done').kind, null); // no query — must not match every task
  assert.equal(parseCommand('x'.repeat(600)).kind, null);
  assert.equal(parseCommand('').kind, null);
});

test('matchTask prefers unique substring matches', () => {
  const items = [
    { id: '1', title: 'Submit the expense report' },
    { id: '2', title: 'Buy groceries' },
  ];
  assert.equal(matchTask(items, 'groceries')?.id, '2');
  assert.equal(matchTask(items, 'expense')?.id, '1');
});

test('matchTask exact title wins among multiple substring hits', () => {
  const items = [
    { id: '1', title: 'Call amma' },
    { id: '2', title: 'Call amma about the trip' },
  ];
  assert.equal(matchTask(items, 'call amma')?.id, '1');
});

test('matchTask returns null on ambiguous or missing matches — wrong completion is worse', () => {
  const items = [
    { id: '1', title: 'Call amma' },
    { id: '2', title: 'Call amma about the trip' },
  ];
  assert.equal(matchTask(items, 'call'), null); // ambiguous substring
  assert.equal(matchTask(items, 'dentist'), null); // no match
  assert.equal(matchTask([], 'anything'), null);
});

test('matchTask word-overlap fallback catches reordered phrasing', () => {
  const items = [{ id: '1', title: 'Submit expense report friday' }];
  assert.equal(matchTask(items, 'expense report submit')?.id, '1');
});

test('isSelfChat only trusts the owner number in a direct chat', () => {
  assert.equal(isSelfChat('919999999999@s.whatsapp.net', '919999999999:5@s.whatsapp.net'), true);
  assert.equal(isSelfChat('918888888888@s.whatsapp.net', '919999999999:5@s.whatsapp.net'), false);
  assert.equal(isSelfChat('12345@g.us', '919999999999:5@s.whatsapp.net'), false); // never groups
  assert.equal(isSelfChat(null, '919999999999'), false);
  assert.equal(isSelfChat('919999999999@s.whatsapp.net', null), false);
});

test('formatTaskList handles empty and populated lists', () => {
  assert.match(formatTaskList([]), /No pending tasks/);
  const out = formatTaskList([
    { title: 'A task', dueDate: null, recurrence: 'daily' },
    { title: 'Overdue one', dueDate: '2020-01-01' },
  ]);
  assert.match(out, /A task/);
  assert.match(out, /overdue/);
  assert.match(out, /🔁daily/);
});

test('parseCommand quick-capture: plain, today, tomorrow, remind-me forms', () => {
  const plain = parseCommand('task buy milk');
  assert.equal(plain.kind, 'add');
  assert.equal(plain.query, 'buy milk');
  assert.equal(plain.dueDate, null);

  const today = parseCommand('add call the bank today');
  assert.equal(today.kind, 'add');
  assert.equal(today.query, 'call the bank');
  const istToday = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
  assert.equal(today.dueDate, istToday);

  const tomorrow = parseCommand('remind me to submit the form tomorrow');
  assert.equal(tomorrow.kind, 'add');
  assert.equal(tomorrow.query, 'submit the form');
  const expected = new Date(Date.now() + (330 + 24 * 60) * 60 * 1000);
  assert.equal(tomorrow.dueDate, expected.toISOString().slice(0, 10));
});

test('parseCommand quick-capture preserves case and rejects empty bodies', () => {
  const parsed = parseCommand('task Submit the AICTE Report tomorrow');
  assert.equal(parsed.query, 'Submit the AICTE Report');
  assert.equal(parseCommand('task').kind, null);
  assert.equal(parseCommand('add   ').kind, null);
});

test('parseCommand snooze defaults to tomorrow', () => {
  const parsed = parseCommand('snooze submit report');
  assert.equal(parsed.kind, 'snooze');
  assert.equal(parsed.query, 'submit report');
  // Owner-local (IST default) tomorrow — the UTC-shifted day count matches
  // what the digest scheduler uses.
  const offsetMin = 330;
  const tomorrow = new Date(Date.now() + (offsetMin + 24 * 60) * 60 * 1000);
  assert.equal(parsed.dueDate, tomorrow.toISOString().slice(0, 10));
});

test('parseCommand snooze next week adds seven days', () => {
  const parsed = parseCommand('snooze Submit Report next week');
  assert.equal(parsed.kind, 'snooze');
  assert.equal(parsed.query, 'Submit Report');
  const week = new Date(Date.now() + (330 + 7 * 24 * 60) * 60 * 1000);
  assert.equal(parsed.dueDate, week.toISOString().slice(0, 10));
});

test('parseCommand snooze without a query is not a command', () => {
  assert.equal(parseCommand('snooze').kind, null);
});

test('helpText documents the snooze command', () => {
  assert.ok(helpText().includes('snooze'));
});

test('formatTaskList marks urgent and high priorities', () => {
  const out = formatTaskList([
    { title: 'Call the bank', priority: 'urgent' },
    { title: 'Submit report', priority: 'high' },
    { title: 'Water plants', priority: 'low' },
  ]);
  assert.ok(out.includes('‼️ Call the bank'), 'urgent marked');
  assert.ok(out.includes('❗ Submit report'), 'high marked');
  const lowLine = out.split('\n').find((l) => l.includes('Water plants')) || '';
  assert.ok(!lowLine.includes('‼️') && !lowLine.includes('❗'), 'low unmarked');
});

test('formatDue labels follow the owner-local date, not UTC', () => {
  // With the default +330 offset the local "today" is the IST date; a task
  // due on that date must read due-today regardless of what UTC thinks.
  const offsetMin = 330;
  const istToday = new Date(Date.now() + offsetMin * 60 * 1000).toISOString().slice(0, 10);
  const out = formatTaskList([{ title: 'Timezone probe', priority: 'medium', dueDate: istToday }]);
  assert.ok(out.includes('(due today)'), 'IST-dated task reads due today');
});


