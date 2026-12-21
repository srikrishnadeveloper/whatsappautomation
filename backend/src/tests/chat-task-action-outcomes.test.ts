/**
 * Regression tests for task-action truthfulness in chat responses.
 *
 * `handleTaskAction` returns null only when no task intent exists. Once a task
 * intent exists, action:'none' is meaningful failure/validation evidence — not
 * a reason to hide the outcome and let the AI improvise around it. Internal
 * storage errors must still be generic because this surface reaches the user's
 * conversation UI.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import chatRouter from '../routes/chat';
import { hybridActionItems } from '../services/hybrid-action-items';

const src = readFileSync(join(__dirname, '..', '..', 'src', 'routes', 'chat.ts'), 'utf8');

async function postChat(message: string): Promise<{ status: number; body: any }> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.userId = `chat-task-action-${Date.now()}-${Math.random()}`;
    next();
  });
  app.use(chatRouter);

  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

test('buffered chat exposes validation failures instead of hiding them', async () => {
  const { status, body } = await postChat('create task');
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.equal(body.data.message.taskAction.action, 'none');
  assert.match(body.data.message.taskAction.error, /specify a task title/i);
});

test('buffered chat exposes storage failure as generic sanitized task evidence', async () => {
  const originalGetAll = hybridActionItems.getAll;
  const internalDetail = `sensitive backend detail ${Date.now()}`;
  (hybridActionItems as any).getAll = async () => {
    throw new Error(internalDetail);
  };
  try {
    const { status, body } = await postChat('list my tasks');
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.message.taskAction.action, 'none');
    assert.equal(body.data.message.taskAction.error, 'Task action failed — please try again');
    assert.equal(JSON.stringify(body.data.message.taskAction).includes(internalDetail), false);
  } finally {
    (hybridActionItems as any).getAll = originalGetAll;
  }
});

test('streaming response uses the same task-action attachment contract', () => {
  assert.match(src, /if \(\(chunk as any\)\.done && taskAction\) \{\s+\(chunk as any\)\.taskAction = taskAction;/);
  assert.equal(
    src.includes("taskAction && taskAction.action !== 'none'"),
    false,
    'hiding action:none outcomes drops validation/storage failure evidence'
  );
});
