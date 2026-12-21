/**
 * Privacy filter contract tests. The filter is the gatekeeper between the
 * user's WhatsApp messages and the AI model: what it leaks is a privacy
 * breach, what it over-blocks is silent product breakage. Pin both sides.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import { filterPrivateMessages } from '../services/privacy-filter';
import { blockSender, unblockSender } from '../services/privacy-settings';

const U = 'privacy-test-user';

function msg(overrides: Record<string, any> = {}): any {
  return {
    sender: '919999999999@s.whatsapp.net',
    chat_name: '919999999999@s.whatsapp.net',
    content: 'hello',
    metadata: {},
    ...overrides,
  };
}

beforeEach(async () => {
  // Best-effort cleanup of the in-memory block list between tests.
  for (const jid of ['911111111111@s.whatsapp.net', '12036399@g.us']) {
    try { await unblockSender(U, jid); } catch { /* absent is fine */ }
  }
});

test('newsletter spam is filtered before reaching the AI', async () => {
  const out = await filterPrivateMessages([
    msg(),
    msg({ sender: '1234@newsletter', chat_name: '1234@newsletter' }),
  ], U);
  assert.strictEqual(out.length, 1, 'newsletter message must be dropped');
});

test('metadata.private=true is honored — the explicit user opt-out', async () => {
  const out = await filterPrivateMessages([
    msg(),
    msg({ metadata: { private: true } }),
  ], U);
  assert.strictEqual(out.length, 1, 'explicitly-private message must be dropped');
});

test('classification=private is NOT filtered — personal DMs belong to the user', async () => {
  const out = await filterPrivateMessages([
    msg({ classification: 'private' }),
  ], U);
  assert.strictEqual(out.length, 1, 'DM-classified messages must survive: the user wants their own AI to see personal chats');
});

test('blocked sender messages never reach the AI', async () => {
  await blockSender(U, '911111111111@s.whatsapp.net', 'x');
  const out = await filterPrivateMessages([
    msg(),
    msg({ sender: '911111111111@s.whatsapp.net', chat_name: '911111111111@s.whatsapp.net' }),
  ], U);
  assert.strictEqual(out.length, 1);
  assert.ok(!out[0].sender.includes('911111111111'), 'blocked sender message must be dropped');
  await unblockSender(U, '911111111111@s.whatsapp.net');
});

test('blocked group JID drops messages in that chat even when sender differs', async () => {
  await blockSender(U, '12036399@g.us', 'x');
  const out = await filterPrivateMessages([
    msg({ sender: '912222222222@s.whatsapp.net', chat_name: '12036399@g.us' }),
  ], U);
  assert.strictEqual(out.length, 0, 'group membership in a blocked chat must drop the message');
  await unblockSender(U, '12036399@g.us');
});

test('privacy filter matches device suffixes without swallowing numeric prefixes', async () => {
  await blockSender(U, '913333333333@s.whatsapp.net', 'x');
  const out = await filterPrivateMessages([
    msg({ sender: '913333333333:5@s.whatsapp.net', chat_name: '913333333333:5@s.whatsapp.net' }),
    msg({ sender: '91333333333@s.whatsapp.net', chat_name: '91333333333@s.whatsapp.net' }),
  ], U);
  assert.strictEqual(out.length, 1, 'device-qualified blocked identity drops; shorter different number survives');
  assert.ok(out[0].sender.includes('91333333333@'));
  await unblockSender(U, '913333333333@s.whatsapp.net');
});

test('blocking is per-user — other users are unaffected', async () => {
  await blockSender(U, '911111111111@s.whatsapp.net', 'x');
  const other = await filterPrivateMessages([
    msg({ sender: '911111111111@s.whatsapp.net' }),
  ], 'someone-else');
  assert.strictEqual(other.length, 1, 'block list must not leak across users');
  await unblockSender(U, '911111111111@s.whatsapp.net');
});
