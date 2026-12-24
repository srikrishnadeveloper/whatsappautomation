import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'net';
import actionItemsRouter from '../routes/action-items-hybrid';

// Zombie-task prevention pin: a malformed dueDate used to be stored verbatim,
// producing tasks invisible to every date-aware surface (never 'today', never
// overdue, silently dropped from ICS export). The write boundary must refuse
// non-YYYY-MM-DD dates and impossible calendar dates with honest 400s while
// accepting the canonical contract.

async function boot(userId: string) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.userId = userId;
    next();
  });
  app.use(actionItemsRouter);
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, base: `http://127.0.0.1:${port}` };
}

async function post(base: string, body: unknown) {
  const response = await fetch(`${base}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return response;
}

test('POST / refuses a malformed date string instead of storing a zombie task', async () => {
  const { server, base } = await boot(`dateval-${Date.now()}`);
  try {
    const response = await post(base, { title: 'zombie probe', dueDate: 'not-a-date' });
    assert.equal(response.status, 400);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('POST / refuses impossible calendar dates (month 13, Feb 30)', async () => {
  const { server, base } = await boot(`dateval-${Date.now()}-b`);
  try {
    for (const dueDate of ['2026-13-01', '2026-02-30', '2026-02-29']) {
      const response = await post(base, { title: 'impossible', dueDate });
      assert.equal(response.status, 400, `${dueDate} must be refused`);
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('POST / refuses malformed times but accepts valid HH:MM', async () => {
  const { server, base } = await boot(`dateval-${Date.now()}-c`);
  try {
    for (const dueTime of ['25:00', '9pm', '12:60', 'ab:cd']) {
      const response = await post(base, { title: 'time probe', dueTime });
      assert.equal(response.status, 400, `${dueTime} must be refused`);
    }
    const ok = await post(base, { title: 'valid time', dueDate: '2026-12-25', dueTime: '18:00' });
    assert.equal(ok.status, 201);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('POST / accepts the canonical YYYY-MM-DD contract including leap-day correctness', async () => {
  const { server, base } = await boot(`dateval-${Date.now()}-d`);
  try {
    const ok = await post(base, { title: 'canonical', dueDate: '2026-12-25' });
    assert.equal(ok.status, 201);
    const leap = await post(base, { title: 'leap day', dueDate: '2028-02-29' });
    assert.equal(leap.status, 201, '2028 is a leap year — Feb 29 must be accepted');
    const nullDate = await post(base, { title: 'no date' });
    assert.equal(nullDate.status, 201);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('PATCH /:id refuses malformed dates on the update path too', async () => {
  const userId = `dateval-${Date.now()}-e`;
  const { server, base } = await boot(userId);
  try {
    const created = await post(base, { title: 'patch target', dueDate: '2026-12-25' });
    const { data } = await created.json() as { data: { id: string } };
    const response = await fetch(`${base}/${data.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dueDate: 'garbage' }),
    });
    assert.equal(response.status, 400);
    // and a valid update still passes
    const okPatch = await fetch(`${base}/${data.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dueDate: '2027-01-15' }),
    });
    assert.equal(okPatch.status, 200);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
