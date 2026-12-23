import test from 'node:test';
import assert from 'node:assert/strict';
import { detectTaskIntent } from '../services/ai-chat';

// Regression: the backend's own suggestion chips ("Find my tasks", "What
// tasks are due today?") misrouted to inbox search because the list pattern
// only covered list/show/view/get verb-led forms — users clicking the chips
// got "no direct message evidence" instead of their tasks.

test('backend-generated suggestion chips route to the task store', () => {
  for (const q of ['Find my tasks', 'What tasks are due today?', 'Show all my tasks']) {
    assert.equal(detectTaskIntent(q).action, 'list', `"${q}" must route to list`);
  }
});

test('natural question forms route to list', () => {
  for (const q of ['what are my tasks', 'which tasks are pending', 'find tasks', 'what tasks do I have']) {
    assert.equal(detectTaskIntent(q).action, 'list', `"${q}" must route to list`);
  }
});

test('precision guard: inbox questions mentioning tasks are NOT captured', () => {
  for (const q of ['What task did Amma mention', 'what did the task force say', 'Summarize today']) {
    assert.equal(detectTaskIntent(q).action, 'none', `"${q}" must stay out of the task lane`);
  }
});

test('action intents unaffected', () => {
  assert.equal(detectTaskIntent('create task: review notes').action, 'create');
  assert.equal(detectTaskIntent('complete the payment patch').action, 'complete');
  assert.equal(detectTaskIntent('delete task review notes').action, 'delete');
});

test('qualifier-adjective chip forms route to list', () => {
  for (const q of ['Find recent tasks', 'show pending tasks', 'list my open tasks']) {
    assert.equal(detectTaskIntent(q).action, 'list', `"${q}" must route to list`);
  }
});

test('inbox questions must not be swallowed by the task router', () => {
  for (const q of ['show all my messages', 'find messages from HR']) {
    assert.equal(detectTaskIntent(q).action, 'none', `"${q}" must stay an inbox query`);
  }
});

test('meta inbox queries are recognized for deterministic overview', async () => {
  const { isInboxOverviewQuery } = await import('../services/ai-chat');
  for (const q of ['Show all my messages', 'show recent messages', 'list my inbox', 'view conversations']) {
    assert.equal(isInboxOverviewQuery(q), true, `"${q}" must route to inbox overview`);
  }
  for (const q of ['find messages from HR', 'show my tasks', 'what did priya say']) {
    assert.equal(isInboxOverviewQuery(q), false, `"${q}" must stay a keyword/query search`);
  }
});
