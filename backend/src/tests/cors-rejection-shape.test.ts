import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// CORS rejection must be a deliberate 403, never a bare 500: the rejection is
// enforcement, not a server fault — 5xx noise from internet scanners and
// misconfigured integrations masks real incidents in any error-rate monitor.
test('blocked origins carry status 403 on the error', () => {
  const src = readFileSync(path.join(__dirname, '../../src/index.ts'), 'utf8');
  assert.ok(src.includes('blocked.status = 403'), 'CORS rejection lost its deliberate 403 status');
  assert.ok(!src.includes("callback(new Error('Not allowed by CORS')"), 'bare-Error CORS rejection is back — 500 noise');
});
