import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// This is intentionally a source-level regression guard: the passive-read
// guarantee is a configuration invariant, not something a unit test can prove
// by connecting to WhatsApp. If future code explicitly marks messages read,
// this test must fail before that behavior ships.
const sourcePath = path.join(__dirname, '../../src/services/whatsapp-integrated.ts');
const source = readFileSync(sourcePath, 'utf8');

test('WhatsApp socket stays passive on connect', () => {
  assert.match(
    source,
    /markOnlineOnConnect:\s*false/,
    'Baileys must keep markOnlineOnConnect disabled so ingestion does not mark the client actively online'
  );
});

test('project code never sends explicit read receipts', () => {
  assert.equal(
    /\.readMessages\s*\(/.test(source),
    false,
    'Do not call Baileys readMessages(): it sends the explicit blue-tick/read receipt and clears unread state'
  );
});

test('message ingestion still processes notify and append events', () => {
  assert.match(source, /messages\.upsert/);
  assert.match(source, /['"]notify['"]/);
  assert.match(source, /['"]append['"]/);
});
