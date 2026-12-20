import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'net';
import actionItemsRouter from '../routes/action-items-hybrid';
import { hybridActionItems } from '../services/hybrid-action-items';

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
  originalMessage: 'route regression probe',
  aiConfidence: null,
  completedAt: null,
};

test('POST /bulk/complete reaches the bulk handler instead of /:id/complete', async () => {
  const userId = `bulk-route-${Date.now()}`;
  const first = await hybridActionItems.add({ ...baseItem, title: 'bulk first' }, userId);
  const second = await hybridActionItems.add({ ...baseItem, title: 'bulk second' }, userId);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.userId = userId;
    next();
  });
  app.use(actionItemsRouter);

  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/bulk/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [first.id, second.id] }),
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { completed?: string[]; failed?: string[] };
    assert.deepEqual(body.completed, [first.id, second.id]);
    assert.deepEqual(body.failed, []);

    assert.equal((await hybridActionItems.get(first.id, userId))?.status, 'completed');
    assert.equal((await hybridActionItems.get(second.id, userId))?.status, 'completed');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('POST /bulk/complete validates the bulk body at the bulk boundary', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.userId = `bulk-invalid-${Date.now()}`;
    next();
  });
  app.use(actionItemsRouter);

  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/bulk/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: 'not-an-array' }),
    });
    assert.equal(response.status, 400);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
