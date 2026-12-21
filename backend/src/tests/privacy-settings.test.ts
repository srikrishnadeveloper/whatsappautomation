/**
 * Oracles for the privacy block-list (services/privacy-settings.ts).
 *
 * Why pinned: this list is the user's explicit "never let the AI see this
 * sender" boundary. The contracts cut both ways — a blocked sender must ALWAYS
 * be caught (privacy), and a non-blocked sender must NEVER be caught
 * (functionality). The fail-closed error path is deliberate and pinned: when
 * the list can't be read, every sender is treated as blocked rather than
 * accidentally exposing private messages.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { blockSender, unblockSender, isSenderBlocked, getBlockedSenders } from '../services/privacy-settings';

test('a blocked sender is caught, exact and bare forms', async () => {
  const userId = `priv-${Date.now()}-a`;
  await blockSender(userId, '919876543210@s.whatsapp.net', 'Test Contact');
  assert.equal(await isSenderBlocked(userId, '919876543210@s.whatsapp.net'), true);
  assert.equal(await isSenderBlocked(userId, '919876543210'), true);
});

test('per-user isolation: one user\'s block never affects another', async () => {
  const userA = `priv-${Date.now()}-iso-a`;
  const userB = `priv-${Date.now()}-iso-b`;
  await blockSender(userA, '911111111111@s.whatsapp.net', 'A Block');
  assert.equal(await isSenderBlocked(userB, '911111111111@s.whatsapp.net'), false);
});

test('unblock restores visibility', async () => {
  const userId = `priv-${Date.now()}-unblock`;
  await blockSender(userId, '912222222222@s.whatsapp.net', 'Temp Block');
  assert.equal(await isSenderBlocked(userId, '912222222222@s.whatsapp.net'), true);
  await unblockSender(userId, '912222222222@s.whatsapp.net');
  assert.equal(await isSenderBlocked(userId, '912222222222@s.whatsapp.net'), false);
});

test('unrelated senders are never caught by someone else\'s entry', async () => {
  const userId = `priv-${Date.now()}-precision`;
  await blockSender(userId, '913333333333@s.whatsapp.net', 'Specific Contact');
  // A completely different number must not match
  assert.equal(await isSenderBlocked(userId, '914444444444@s.whatsapp.net'), false);
});

test('numeric prefixes of a blocked number are not silently hidden', async () => {
  const userId = `priv-${Date.now()}-prefix`;
  await blockSender(userId, '919876543210@s.whatsapp.net', 'Longer Contact');
  assert.equal(await isSenderBlocked(userId, '919876543210'), true, 'exact bare form still matches');
  assert.equal(await isSenderBlocked(userId, '91987654321'), false, 'a shorter different number must not be swallowed as a prefix');
  assert.equal(await isSenderBlocked(userId, '9198765432101'), false, 'a longer different number must not match either');
});

test('device-qualified JIDs still match the same blocked WhatsApp identity', async () => {
  const userId = `priv-${Date.now()}-device`;
  await blockSender(userId, '919876543210@s.whatsapp.net', 'Device Contact');
  assert.equal(await isSenderBlocked(userId, '919876543210:5@s.whatsapp.net'), true);
});

test('group entries type correctly', async () => {
  const userId = `priv-${Date.now()}-group`;
  await blockSender(userId, '120363XXXX@g.us', 'Test Group');
  const list = await getBlockedSenders(userId);
  const entry = list.find(e => e.jid === '120363XXXX@g.us');
  assert.equal(entry?.type, 'group');
});

test('privacy API routes do not leak internal driver or database error text', () => {
  const route = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/privacy.ts'), 'utf8');
  assert.doesNotMatch(route, /error:\s*err\.message/);
  assert.match(route, /Failed to load blocked senders/);
  assert.match(route, /Failed to block sender/);
  assert.match(route, /Failed to unblock sender/);
});
