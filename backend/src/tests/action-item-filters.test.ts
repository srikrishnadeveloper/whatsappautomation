import test from 'node:test';
import assert from 'node:assert/strict';
import { hybridActionItems } from '../services/hybrid-action-items';

const base = {
  description: '',
  priority: 'medium' as const,
  status: 'pending' as const,
  category: 'other' as const,
  sender: 'tester',
  chatName: null,
  originalMessage: '',
  dueTime: null,
  tags: [] as string[],
  dueDate: null as string | null,
  messageId: null,
  aiConfidence: null,
  completedAt: null,
};

test('tag filter matches case-insensitively', async () => {
  const a = await hybridActionItems.add({ ...base, title: 'tag-target-a', tags: ['College'] }, 'filter-test-user');
  await hybridActionItems.add({ ...base, title: 'tag-other-b', tags: ['work'] }, 'filter-test-user');

  const lower = await hybridActionItems.getAll({ tag: 'college', userId: 'filter-test-user' });
  assert.ok(lower.data.some(i => i.id === a.id), 'lowercase query should match capitalized tag');
  assert.ok(lower.data.every(i => i.tags.map(t => t.toLowerCase()).includes('college')));

  const upper = await hybridActionItems.getAll({ tag: 'COLLEGE', userId: 'filter-test-user' });
  assert.ok(upper.data.some(i => i.id === a.id), 'uppercase query should match too');
});

test('tag filter excludes items without the tag', async () => {
  const res = await hybridActionItems.getAll({ tag: 'nonexistent-tag-xyz', userId: 'filter-test-user' });
  assert.equal(res.data.length, 0);
});

test('dueBefore/dueAfter bound the results by dueDate', async () => {
  const early = await hybridActionItems.add({ ...base, title: 'due-early', dueDate: '2026-01-05' }, 'filter-test-user');
  const mid = await hybridActionItems.add({ ...base, title: 'due-mid', dueDate: '2026-01-15' }, 'filter-test-user');
  const late = await hybridActionItems.add({ ...base, title: 'due-late', dueDate: '2026-01-25' }, 'filter-test-user');

  const before = await hybridActionItems.getAll({ dueBefore: '2026-01-15', userId: 'filter-test-user' });
  const beforeIds = before.data.map(i => i.id);
  assert.ok(beforeIds.includes(early.id));
  assert.ok(beforeIds.includes(mid.id), 'inclusive boundary');
  assert.ok(!beforeIds.includes(late.id));

  const after = await hybridActionItems.getAll({ dueAfter: '2026-01-15', userId: 'filter-test-user' });
  const afterIds = after.data.map(i => i.id);
  assert.ok(afterIds.includes(late.id));
  assert.ok(afterIds.includes(mid.id), 'inclusive boundary');
  assert.ok(!afterIds.includes(early.id));

  const range = await hybridActionItems.getAll({ dueAfter: '2026-01-06', dueBefore: '2026-01-24', userId: 'filter-test-user' });
  const rangeIds = range.data.map(i => i.id);
  assert.deepEqual(rangeIds.filter(id => [early.id, mid.id, late.id].includes(id)), [mid.id]);
});

test('items without a dueDate are excluded from date-range filters', async () => {
  const noDate = await hybridActionItems.add({ ...base, title: 'no-date', dueDate: null }, 'filter-test-user');
  const res = await hybridActionItems.getAll({ dueBefore: '2027-01-01', userId: 'filter-test-user' });
  assert.ok(!res.data.map(i => i.id).includes(noDate.id));
});
