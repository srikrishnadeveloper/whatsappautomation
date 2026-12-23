import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'net';
import chatRouter from '../routes/chat';
import { hybridActionItems } from '../services/hybrid-action-items';

// Regression pin for the severe silent-mutation defect fixed 2026-12-23:
// a write action ("complete review") matching MULTIPLE tasks must refuse
// with disambiguation naming the matches — never silently pick one. Before
// the fix, whichever task the store returned first was mutated and the user
// could never know it was the wrong one.
const baseItem = {
  messageId: null,
  description: null,
  sender: 'Manual',
  chatName: null,
  priority: 'medium' as const,
  status: 'pending' as const,
  category: 'other' as const,
  dueDate: null,
  dueTime: null,
  tags: [] as string[],
  originalMessage: 'multimatch pin',
  aiConfidence: null,
  completedAt: null,
};

test('multi-match complete refuses with disambiguation instead of mutating', async () => {
  const userId = `multimatch-${Date.now()}`;
  const first = await hybridActionItems.add({ ...baseItem, title: 'review alpha pin' }, userId);
  const second = await hybridActionItems.add({ ...baseItem, title: 'review beta pin' }, userId);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).userId = userId;
    next();
  });
  app.use(chatRouter);
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'complete review' }),
    });
    const json = await res.json() as any;
    const action = json.data?.message?.taskAction;
    assert.equal(action?.action, 'none',
      `multi-match must refuse, got action=${action?.action} — silent-mutation regression!`);
    assert.match(String(action?.error || ''), /2 pending tasks match/,
      `refusal must disclose the match count, got "${action?.error}"`);
    assert.match(String(action?.error || ''), /review alpha pin/,
      'refusal must name the matches so the user can re-ask specifically');
    // neither task may have been mutated
    const { data: remaining } = await hybridActionItems.getAll({ status: 'pending', userId, limit: 100 });
    const ids = remaining.map((t: any) => t.id);
    assert.ok(ids.includes(first.id) && ids.includes(second.id),
      'both tasks must remain pending — no silent completion');
  } finally {
    server.close();
    await hybridActionItems.delete(first.id, userId).catch(() => {});
    await hybridActionItems.delete(second.id, userId).catch(() => {});
  }
});

test('single-match complete still completes exactly that task', async () => {
  const userId = `singlematch-${Date.now()}`;
  const only = await hybridActionItems.add({ ...baseItem, title: 'unique completion target pin' }, userId);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).userId = userId;
    next();
  });
  app.use(chatRouter);
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'complete unique completion target' }),
    });
    const json = await res.json() as any;
    const action = json.data?.message?.taskAction;
    assert.equal(action?.action, 'completed',
      `unique match must complete, got action=${action?.action} error=${action?.error}`);
    assert.equal(action?.taskId, only.id, 'the completed task must be the unique match');
  } finally {
    server.close();
    await hybridActionItems.delete(only.id, userId).catch(() => {});
  }
});
