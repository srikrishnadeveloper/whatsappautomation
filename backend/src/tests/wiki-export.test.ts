import test from 'node:test';
import { USER_DATA_TABLES, deleteAuthUserAccount } from '../services/account-deletion';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { buildWikiMarkdown, GitHubWriteTimeoutError, redactSensitive, wikiPathForDate, writeWikiMarkdownToGitHub } from '../services/wiki-export';
import type { DailySummaryData } from '../services/daily-summary';

import { registrationAllowed } from '../routes/auth-supabase';
import { extractToken } from '../middleware/auth-supabase';
import { hybridMessageStore } from '../services/hybrid-message-store';
import { hybridActionItems } from '../services/hybrid-action-items';
import { encryptContent, decryptContent, encryptBinaryContent, decryptBinaryContent, isBinaryEncrypted } from '../services/encryption';
import { detectTaskIntent } from '../services/ai-chat';


function fixture(): DailySummaryData {
  return {
    date: '2026-12-15T00:00:00.000Z',
    narrative: 'API narrative',
    highlights: ['5 messages from user@example.com'],
    stats: {
      totalMessages: 5,
      totalSenders: 2,
      urgentMessages: 1,
      tasksCreated: 1,
      tasksCompleted: 1,
      categories: { work: 4, personal: 1 },
      topSenders: [{ sender: 'Mithun +91 7200374802', count: 4 }],
    },
    tasks: {
      created: [{ id: '1', title: 'Call +91 7200374802 about https://example.com/private', priority: 'high' }],
      completed: [{ id: '2', title: 'Email user@example.com', priority: 'medium' }],
    },
    recentMessages: [{ id: 'm1', content: 'SECRET RAW BODY' }],
  };
}


test('github wiki write timeout is explicit indeterminate outcome, never clean failure', async () => {
  const oldFetch = globalThis.fetch;
  const oldToken = process.env.JOS_WIKI_GITHUB_TOKEN;
  const oldRepo = process.env.JOS_WIKI_REPO;
  process.env.JOS_WIKI_GITHUB_TOKEN = 'test-token';
  process.env.JOS_WIKI_REPO = 'owner/wiki';
  globalThis.fetch = (async (_input: any, init?: RequestInit) => {
    if ((init?.method || 'GET').toUpperCase() === 'PUT') {
      throw new DOMException('The operation timed out', 'TimeoutError');
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  try {
    await assert.rejects(
      () => writeWikiMarkdownToGitHub('# daily\n', '2026-12-15T10:00:00Z'),
      (error: any) => error instanceof GitHubWriteTimeoutError && error.indeterminate === true,
    );
  } finally {
    globalThis.fetch = oldFetch;
    if (oldToken === undefined) delete process.env.JOS_WIKI_GITHUB_TOKEN;
    else process.env.JOS_WIKI_GITHUB_TOKEN = oldToken;
    if (oldRepo === undefined) delete process.env.JOS_WIKI_REPO;
    else process.env.JOS_WIKI_REPO = oldRepo;
  }

  const route = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/wiki-export.ts'), 'utf8');
  assert.match(route, /error\?\.indeterminate[\s\S]*?status\(502\)/);
  assert.match(route, /same daily wiki path is reused/);
});

test('wiki markdown never includes raw message bodies', () => {
  const md = buildWikiMarkdown(fixture(), { includeSenders: true, includeTasks: true });
  assert.equal(md.includes('SECRET RAW BODY'), false);
  assert.match(md, /raw message bodies are intentionally omitted/i);
});

test('wiki markdown redacts emails urls phones and long numbers', () => {
  const md = buildWikiMarkdown(fixture(), { includeSenders: true, includeTasks: true });
  assert.equal(md.includes('user@example.com'), false);
  assert.equal(md.includes('7200374802'), false);
  assert.equal(md.includes('https://example.com/private'), false);
  assert.match(md, /\[email\]/);
  assert.match(md, /\[phone\/number\]/);
  assert.match(md, /\[url\]/);
});

test('sender names and task titles are opt-in', () => {
  const md = buildWikiMarkdown(fixture());
  assert.equal(md.includes('Most Active Contacts'), false);
  assert.equal(md.includes('Tasks Created'), false);
});

test('wiki export path is deterministic and safe', () => {
  assert.equal(wikiPathForDate('2026-12-15T10:00:00Z'), 'wiki/personal/whatsapp-daily-2026-12-15.md');
});

test('redactSensitive handles empty input', () => {
  assert.equal(redactSensitive(''), '');
});

test('clear routes are registered before parameterized id routes', () => {
  const root = path.resolve(__dirname, '..', '..');
  for (const rel of ['src/routes/messages-hybrid.ts', 'src/routes/action-items-hybrid.ts']) {
    const source = readFileSync(path.join(root, rel), 'utf8');
    assert.ok(
      source.indexOf("router.delete('/clear'") < source.indexOf("router.delete('/:id'"),
      `${rel} must register /clear before /:id`,
    );
  }
});

test('registration is closed unless explicitly enabled or allowlisted', () => {
  const oldFlag = process.env.ALLOW_REGISTRATION;
  const oldList = process.env.ALLOWED_REGISTRATION_EMAILS;
  try {
    delete process.env.ALLOW_REGISTRATION;
    delete process.env.ALLOWED_REGISTRATION_EMAILS;
    assert.equal(registrationAllowed('person@example.com'), false);

    process.env.ALLOW_REGISTRATION = 'true';
    assert.equal(registrationAllowed('person@example.com'), true);

    process.env.ALLOW_REGISTRATION = 'false';
    process.env.ALLOWED_REGISTRATION_EMAILS = 'owner@example.com, second@example.com';
    assert.equal(registrationAllowed('OWNER@example.com'), true);
    assert.equal(registrationAllowed('other@example.com'), false);
  } finally {
    if (oldFlag === undefined) delete process.env.ALLOW_REGISTRATION;
    else process.env.ALLOW_REGISTRATION = oldFlag;
    if (oldList === undefined) delete process.env.ALLOWED_REGISTRATION_EMAILS;
    else process.env.ALLOWED_REGISTRATION_EMAILS = oldList;
  }
});

test('query-string tokens never authenticate API endpoints', () => {
  const req = (url: string) => ({ headers: {}, query: { token: 'abc' }, originalUrl: url, url } as any);
  assert.equal(extractToken(req('/api/actions/stream?token=abc')), null);
  assert.equal(extractToken(req('/api/whatsapp/events?token=abc')), null);
  assert.equal(extractToken(req('/api/messages?token=abc')), null);
  assert.equal(extractToken(req('/api/actions/streamextra?token=abc')), null);
});



test('ownerless whatsapp sessions do not expose private state before being claimed', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/whatsapp.ts'), 'utf8');
  assert.match(source, /if \(!owner && !\(req\.method === 'POST' && req\.path === '\/start'\)\)/);
  assert.match(source, /WhatsApp session has no owner yet/);
});

test('account deletion sweep covers private user-owned tables', () => {
  assert(USER_DATA_TABLES.includes('ai_chat_history'));
  assert(USER_DATA_TABLES.includes('user_memory'));
  assert(USER_DATA_TABLES.includes('media_cache_refs'));
  assert(USER_DATA_TABLES.includes('privacy_blocked_senders'));
  assert(USER_DATA_TABLES.includes('gmail_sync_state'));
  assert(USER_DATA_TABLES.includes('whatsapp_sessions'));
});



test('auth identity deletion fails closed without service role or on admin errors', async () => {
  let calls = 0;
  const admin = (error: any = null) => ({
    auth: {
      admin: {
        deleteUser: async () => {
          calls += 1;
          return { data: {}, error };
        },
      },
    },
  });

  const missing = await deleteAuthUserAccount('user-1', admin(), false);
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.status, 503);
    assert.match(missing.message, /SUPABASE_SERVICE_ROLE_KEY/);
  }
  assert.equal(calls, 0);

  const failed = await deleteAuthUserAccount('user-1', admin(new Error('provider rejected')), true);
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.equal(failed.status, 500);
  assert.equal(calls, 1);

  const deleted = await deleteAuthUserAccount('user-1', admin(), true);
  assert.deepEqual(deleted, { ok: true });
  assert.equal(calls, 2);
});

test('account deletion route uses inspected auth deletion before any success response', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/auth-supabase.ts'), 'utf8');
  assert.match(source, /deleteAuthUserAccount\(userId\)/);
  assert.match(source, /if \(!authUserDeletion\.ok\)/);
  assert.match(source, /Account deletion incomplete:/);
  const deletePosition = source.indexOf('deleteAuthUserAccount(userId)');
  const successPosition = source.indexOf("res.json({ success: true, message: 'Account deleted' })");
  assert(deletePosition >= 0 && successPosition > deletePosition);
});

test('settings account deletion honors failure before logout', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', '..', 'frontend/frontend/src/pages/Settings.tsx'), 'utf8');
  const start = source.indexOf('const handleDeleteAccount');
  const end = source.indexOf('const exportDailyWiki', start);
  assert(start >= 0 && end > start);
  const block = source.slice(start, end);
  assert.match(block, /res\.ok/);
  assert.match(block, /json\.success/);
  assert.match(block, /json\.message/);
  assert(block.indexOf('if (!res.ok || !json.success)') < block.indexOf('await logout()'));
});

test('activity logs are restricted to the WhatsApp session owner', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/logs.ts'), 'utf8');
  assert.match(source, /getSessionOwner/);
  assert.match(source, /owner !== req\.userId/);
  assert.match(source, /available only to the WhatsApp session owner/);
});

test('action item SSE broadcasts are isolated by user', () => {
  // The registry lives in the service layer so non-HTTP writers (the WhatsApp
  // command loop) broadcast through the same isolation boundary.
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/action-events.ts'), 'utf8');
  assert.match(source, /Map<string, Set<Response>>/);
  assert.match(source, /broadcastActionEvent\(userId: string \| undefined/);
  assert.match(source, /sseClients\.get\(userId\)/);
  assert.equal(source.includes('sseClients.forEach'), false);
});

test('in-memory message fallback isolates users', async () => {
  const suffix = Date.now().toString();
  const userA = `mem-user-a-${suffix}`;
  const userB = `mem-user-b-${suffix}`;
  const created = await hybridMessageStore.add({
    sender: 'Tester', chat_name: null, timestamp: new Date().toISOString(), content: 'private A',
    message_type: 'text', classification: null, decision: null, priority: null, ai_reasoning: null, metadata: {},
  }, userA);

  assert.equal((await hybridMessageStore.getAll({ userId: userB, limit: 10000 })).total, 0);
  assert.equal(await hybridMessageStore.get(created.id, userB), undefined);
  assert.equal(await hybridMessageStore.update(created.id, { priority: 'high' }, userB), null);
  const attemptedOwnershipChange = await hybridMessageStore.update(created.id, { user_id: userB } as any, userA);
  assert.equal(attemptedOwnershipChange?.user_id, userA);
  assert.equal(await hybridMessageStore.delete(created.id, userB), false);
  assert((await hybridMessageStore.get(created.id, userA))?.content === 'private A');
  await hybridMessageStore.delete(created.id, userA);
});

test('in-memory action item fallback isolates users', async () => {
  const suffix = Date.now().toString();
  const userA = `act-user-a-${suffix}`;
  const userB = `act-user-b-${suffix}`;
  const created = await hybridActionItems.add({
    messageId: null, title: 'private task', description: null, sender: 'Tester', chatName: null,
    priority: 'medium', status: 'pending', category: 'other', dueDate: null, dueTime: null,
    tags: [], originalMessage: null, aiConfidence: null, completedAt: null,
  }, userA);

  assert.equal((await hybridActionItems.getAll({ userId: userB, limit: 10000 })).total, 0);
  assert.equal(await hybridActionItems.get(created.id, userB), undefined);
  assert.equal(await hybridActionItems.update(created.id, { title: 'stolen' }, userB), null);
  const attemptedOwnershipChange = await hybridActionItems.update(created.id, { userId: userB } as any, userA);
  assert.equal(attemptedOwnershipChange?.userId, userA);
  assert.equal(await hybridActionItems.delete(created.id, userB), false);
  assert((await hybridActionItems.get(created.id, userA))?.title === 'private task');
  await hybridActionItems.delete(created.id, userA);
});


test('message encryption round-trips and rejects weak secrets', () => {
  const oldSecret = process.env.ENCRYPTION_SECRET;
  try {
    delete process.env.ENCRYPTION_SECRET;
    assert.equal(encryptContent('plain'), 'plain');

    process.env.ENCRYPTION_SECRET = 'x'.repeat(32);
    const encrypted = encryptContent('private message');
    assert.match(encrypted, /^enc:/);
    assert.equal(encrypted.includes('private message'), false);
    assert.equal(decryptContent(encrypted), 'private message');

    const plaintextMedia = Buffer.from('private media bytes');
    const encryptedMedia = encryptBinaryContent(plaintextMedia);
    assert.equal(isBinaryEncrypted(encryptedMedia), true);
    assert.equal(encryptedMedia.includes(plaintextMedia), false);
    assert.deepEqual(decryptBinaryContent(encryptedMedia), plaintextMedia);
    assert.deepEqual(decryptBinaryContent(plaintextMedia), plaintextMedia);

    process.env.ENCRYPTION_SECRET = 'short';
    assert.throws(() => encryptContent('private message'), /at least 32 characters/);
  } finally {
    if (oldSecret === undefined) delete process.env.ENCRYPTION_SECRET;
    else process.env.ENCRYPTION_SECRET = oldSecret;
  }
});


test('persistent whatsapp media is encrypted before disk storage', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/whatsapp-integrated.ts'), 'utf8');
  assert.match(source, /encryptBinaryContent\(entry\.buffer\)/);
  assert.match(source, /decryptBinaryContent\(storedBuffer\)/);
  assert.match(source, /encryptBinaryContent\(Buffer\.from\(JSON\.stringify\(mediaDiskIndex\)/);
});

test('non-owner JWT refresh cannot hijack the WhatsApp session owner', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/whatsapp-integrated.ts'), 'utf8');
  assert.match(source, /must never take over the WhatsApp session/);
  assert.match(source, /Ignoring JWT refresh from non-owner/);
  assert.match(source, /sessionOwnerId !== userId[\s\S]*?return;/);
  assert.equal(source.includes('Session data owner changed'), false);
});

test('auth credential routes validate scalar input types', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/auth-supabase.ts'), 'utf8');
  assert.match(source, /function isNonEmptyString/);
  assert.match(source, /isNonEmptyString\(email, 254\)/);
  assert.match(source, /isNonEmptyString\(password, 500\)/);
  assert.match(source, /isNonEmptyString\(refreshToken, 4096\)/);
  assert.match(source, /Valid profile values are required/);
});

test('production error handler does not leak internals', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/index.ts'), 'utf8');
  assert.match(source, /status < 500 \|\| process\.env\.NODE_ENV === 'development'/);
  assert.match(source, /: 'Internal Server Error'/);
  assert.equal(source.includes("message: err.message || 'Internal Server Error'"), false);
});

test('chat retrieval fails closed when privacy settings are unavailable', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/privacy-filter.ts'), 'utf8');
  assert.match(source, /Privacy controls must fail closed/);
  assert.match(source, /return \[\];/);
  assert.equal(source.includes('continue with what we have'), false);
});

test('blocked sender lookups fail closed on database errors', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/privacy-settings.ts'), 'utf8');
  assert.match(source, /throw error;/);
  assert.match(source, /Sender privacy check failed closed/);
  assert.match(source, /return true;/);
  assert.equal(/catch \{\s*return memGet\(userId\);/.test(source), false);
});

test('AI search applies blocked sender privacy filtering', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/search.ts'), 'utf8');
  const filter = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/privacy-filter.ts'), 'utf8');
  assert.match(source, /filterPrivateMessages/);
  assert.equal((source.match(/filterPrivateMessages\(messages, userId, req\.supabaseToken\)/g) || []).length >= 4, true);
  assert.match(filter, /Privacy controls must fail closed/);
});

test('clear routes precede parameterized deletes', () => {
  for (const file of ['messages-hybrid.ts', 'action-items-hybrid.ts']) {
    const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes', file), 'utf8');
    assert.ok(source.indexOf("router.delete('/clear'") < source.indexOf("router.delete('/:id'"), `${file} clear route must be registered before :id`);
  }
});

test('message and action item writes reject malformed field types', () => {
  const messages = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/messages-hybrid.ts'), 'utf8');
  const actions = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/action-items-hybrid.ts'), 'utf8');
  assert.match(messages, /sender and content must be non-empty strings/);
  assert.match(messages, /At most 500 messages can be imported at once/);
  assert.match(actions, /Invalid action item update types/);
  assert.match(actions, /up to 200 string IDs/);
  assert.equal(actions.includes('hybridActionItems.update(req.params.id, req.body'), false);
});

test('privacy gate runs before media AI analysis', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/whatsapp-integrated.ts'), 'utf8');
  const privacyIndex = source.indexOf('const isBlocked = await isSenderBlocked');
  const imageAiIndex = source.indexOf('analyzeImageWithGemini(imageBuffer');
  const documentAiIndex = source.indexOf('analyzeDocumentWithGemini(buf');
  assert.ok(privacyIndex > 0);
  assert.ok(imageAiIndex > privacyIndex, 'image AI analysis must happen only after privacy gate');
  assert.ok(documentAiIndex > privacyIndex, 'document AI analysis must happen only after privacy gate');
  assert.match(source, /Privacy gate must run before any media download or Gemini analysis/);
});

test('gmail and classifier endpoints bound token content and batch input', () => {
  const gmail = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/gmail.ts'), 'utf8');
  const classify = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/classify.ts'), 'utf8');
  assert.match(gmail, /accessToken, 8192/);
  assert.match(gmail, /Query filters must be scalar strings/);
  assert.match(gmail, /boundedInt\(req\.body\.maxMessages, 25, 1, 100\)/);
  assert.match(classify, /messages\.length > 100/);
  assert.match(classify, /Valid bounded content and sender values are required/);
});

test('manual activity logs validate bounded enum input', () => {
  const logs = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/logs.ts'), 'utf8');
  assert.match(logs, /validTypes/);
  assert.match(logs, /title\.length > 500/);
  assert.match(logs, /Valid bounded log title\/type values are required/);
});

test('chat session loading fails closed for unknown or unverifiable ownership', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/ai-chat.ts'), 'utf8');
  assert.match(source, /unknown chat session/);
  assert.match(source, /ownership could not be verified/);
  assert.match(source, /conversationStore\.delete\(sessionId\)/);
  assert.equal(/catch \{ conversationStore\.set\(sessionId, \[\]\); \}/.test(source), false);
});

test('chat writes verify session ownership before mutation', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/ai-chat.ts'), 'utf8');
  const push = source.slice(source.indexOf('function pushMessage'));
  assert.match(push, /meta\.userId !== userId/);
  assert.match(push, /Access denied: session belongs to another user/);
});

test('chat route validates model session title and memory input shapes', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/chat.ts'), 'utf8');
  assert.match(source, /Invalid model override/);
  assert.match(source, /Invalid sessionId/);
  assert.match(source, /Invalid session title/);
  assert.match(source, /Bounded non-empty string key and value are required/);
  assert.match(source, /sessionId must be a scalar string/);
});

test('privacy block list writes fail closed and validate jid formats', () => {
  const service = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/privacy-settings.ts'), 'utf8');
  const route = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/privacy.ts'), 'utf8');
  assert.match(service, /if \(error\) throw error;/);
  assert.match(service, /Invalid WhatsApp JID format/);
  assert.match(service, /Invalid phone number format/);
  assert.match(route, /Valid bounded jid and display_name values are required/);
  assert.equal(/catch \{\s*memAdd/.test(service), false);
});

test('request body limits are bounded and general API quota is tighter', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/index.ts'), 'utf8');
  assert.match(source, /JSON_BODY_LIMIT \|\| '1mb'/);
  assert.match(source, /URLENCODED_BODY_LIMIT \|\| '1mb'/);
  assert.match(source, /max: 300/);
});


test('vercel preview cors requires project and owning-team generated host shape', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/index.ts'), 'utf8');
  assert.match(source, /startsWith\('whatsappautomation-'\)/);
  assert.match(source, /endsWith\('-srikrishnadevelopers-projects\.vercel\.app'\)/);
  assert.match(source, /url\.protocol === 'https:'/);
  assert.doesNotMatch(source, /startsWith\('whatsappautomation'\)/);
});


test('gmail bodies and ai reasoning are encrypted at rest and decrypted on read', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/gmail-service.ts'), 'utf8');
  assert.match(source, /body_text: encryptSensitiveGmailField/);
  assert.match(source, /ai_reasoning: encryptSensitiveGmailField/);
  assert.match(source, /\.map\(decryptGmailRow\)/);
});


test('action item bodies are encrypted at rest and decrypted on read', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/supabase-action-items.ts'), 'utf8');
  const gmail = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/gmail-service.ts'), 'utf8');
  assert.match(source, /original_message: encryptContent/);
  assert.match(source, /description: content\.length > 100 \? encryptContent/);
  assert.match(source, /originalMessage: row\.original_message \? decryptContent/);
  assert.match(gmail, /original_message: encryptSensitiveGmailField/);
});


test('encrypted action item search decrypts a bounded server-side window', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/supabase-action-items.ts'), 'utf8');
  assert.match(source, /\.limit\(500\)/);
  assert.match(source, /item\.originalMessage\.toLowerCase\(\)\.includes\(search\)/);
  assert.match(source, /matches\.slice\(offset, offset \+ limit\)/);
});


test('ai chat history message content and titles are encrypted at rest', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/ai-chat.ts'), 'utf8');
  assert.match(source, /messages: messages\.map\(encodeChatMessageForStorage\)/);
  assert.match(source, /title: encryptContent\(title\)/);
  assert.match(source, /decodeChatMessages\(data\.messages\)/);
  assert.match(source, /content: encryptContent\(source\.content/);
});


test('ai user memory values are encrypted at rest', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/ai-chat.ts'), 'utf8');
  assert.match(source, /value: encryptContent\(value\)/);
  assert.match(source, /mem\[row\.key\] = row\.value \? decryptContent\(row\.value\)/);
});


test('whatsapp message sensitive fields and metadata are encrypted at rest', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/hybrid-message-store.ts'), 'utf8');
  assert.match(source, /sender: message\.sender \? encryptContent\(message\.sender\)/);
  assert.match(source, /chat_name: message\.chat_name \? encryptContent\(message\.chat_name\)/);
  assert.match(source, /ai_reasoning: message\.ai_reasoning \? encryptContent\(message\.ai_reasoning\)/);
  assert.match(source, /metadata: encryptMetadata\(message\.metadata\)/);
  assert.match(source, /\[ENC_META_KEY\]: encryptContent\(JSON\.stringify\(sensitiveMetadata\)\)/);
  assert.match(source, /sender: msg\.sender \? decryptContent\(msg\.sender\)/);
  assert.match(source, /metadata: decryptMetadata\(msg\.metadata\)/);
});


test('encrypted whatsapp message search decrypts a bounded server-side window', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/hybrid-message-store.ts'), 'utf8');
  assert.match(source, /filters\?\.search && isEncryptionEnabled\(\)/);
  assert.match(source, /limit: 2000/);
  assert.match(source, /scanWindow\.data\.map\(decryptMessage\)/);
  assert.match(source, /matched\.slice\(offset, offset \+ limit\)/);
});


test('obsolete plaintext user memory service is not present', () => {
  const duplicatePath = path.resolve(__dirname, '..', '..', 'src/services/user-memory.ts');
  assert.equal(existsSync(duplicatePath), false);
});


test('whatsapp session credentials are encrypted at rest', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/supabase-auth-state.ts'), 'utf8');
  assert.match(source, /encodeSessionData\(sessionData\)/);
  assert.match(source, /enc: encryptContent\(JSON\.stringify\(sessionData\)\)/);
  assert.match(source, /decodeSessionData\(rawSessionData\)/);
  assert.match(source, /JSON\.parse\(decrypted, BufferJSON\.reviver\)/);
  assert.match(source, /removeLegacyPlaintextSessionFiles\(localDir\)/);
  assert.match(source, /if \(!isEncryptionEnabled\(\)\) \{\s*try \{\s*const keyFile/);
});


test('persisted whatsapp media protos are encrypted at rest', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/whatsapp-integrated.ts'), 'utf8');
  assert.match(source, /encryptBinaryContent\(serialised\)/);
  assert.match(source, /decryptBinaryContent\(stored\)/);
  assert.match(source, /!isBinaryEncrypted\(stored\) && isEncryptionEnabled\(\)/);
});


test('metadata encryption uses distinctive envelope key not generic enc', () => {
  const serviceSource = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/hybrid-message-store.ts'), 'utf8');
  assert.match(serviceSource, /_enc_meta_v1/);
  assert.match(serviceSource, /ENC_META_KEY\]: encryptContent/);
});


test('ai search cache is user scoped and query logs avoid private content', () => {
  const serviceSource = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/ai-search.ts'), 'utf8');
  const routeSource = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/search.ts'), 'utf8');
  assert.match(serviceSource, /cacheKey\(query, messages\.length, userId\)/);
  assert.match(serviceSource, /update\(`\$\{userId\}:\$\{query\}:\$\{messageCount\}`\)/);
  assert.match(serviceSource, /sha256/);
  assert.match(routeSource, /query\.length > 1000/);
  assert.equal(routeSource.includes('Query: "${query.substring'), false);
  assert.equal(routeSource.includes('Looking for: "${name}"'), false);
});


test('account deletion clears local whatsapp artifacts after logout', () => {
  const routeSource = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/auth-supabase.ts'), 'utf8');
  const serviceSource = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/whatsapp-integrated.ts'), 'utf8');
  assert.match(routeSource, /clearLocalWhatsAppArtifacts\(\)/);
  assert.match(serviceSource, /fs\.rmSync\(SESSION_DIR, \{ recursive: true, force: true \}\)/);
  assert.match(serviceSource, /creds\.json[\s\S]*session\.json/);
});


test('activity stdout redacts private details by default', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/activity-log.ts'), 'utf8');
  assert.match(source, /LOG_SENSITIVE_DETAILS/);
  assert.match(source, /Private message received/);
  assert.match(source, /\[redacted \$\{detailsText\.length\} chars/);
});

test('auth logout revokes the caller session instead of only acknowledging it', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/auth-supabase.ts'), 'utf8');
  assert.match(source, /router\.post\('\/logout', requireAuth/);
  assert.match(source, /supabaseAdmin\.auth\.admin\.signOut\(req\.supabaseToken!, 'local'\)/);
  assert.equal(source.includes('stateless — just acknowledge'), false);
});

test('chat streaming aborts on response close rather than request completion', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/chat.ts'), 'utf8');
  assert.match(source, /res\.on\('close', \(\) => abortCtrl\.abort\(\)\)/);
  assert.equal(source.includes("req.on('close', () => abortCtrl.abort())"), false);
});

test('demo mode is centralized behind the production guard', () => {
  const helper = readFileSync(path.resolve(__dirname, '..', '..', 'src/utils/demo-mode.ts'), 'utf8');
  assert.match(helper, /NODE_ENV !== 'production'/);
  // No route/service may check DEMO_BYPASS directly — a stray env var in a
  // production deployment must never weaken auth or ownership locks.
  for (const rel of ['src/routes/whatsapp.ts', 'src/routes/logs.ts', 'src/routes/gmail.ts', 'src/services/hybrid-message-store.ts', 'src/services/hybrid-action-items.ts', 'src/services/demo-data.ts', 'src/index.ts', 'src/middleware/auth-supabase.ts']) {
    const source = readFileSync(path.resolve(__dirname, '..', '..', rel), 'utf8');
    assert.equal(source.includes("process.env.DEMO_BYPASS"), false, `${rel} must use isDemoMode()`);
  }
});

test('explicit demo mode isolates stores and disables real connector startup', () => {
  const messages = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/hybrid-message-store.ts'), 'utf8');
  const actions = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/hybrid-action-items.ts'), 'utf8');
  const index = readFileSync(path.resolve(__dirname, '..', '..', 'src/index.ts'), 'utf8');
  const demo = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/demo-data.ts'), 'utf8');
  assert.match(messages, /isDemoMode\(\)[\s\S]*?isolated in-memory messages/);
  assert.match(actions, /isDemoMode\(\)[\s\S]*?isolated in-memory action items/);
  assert.match(index, /real WhatsApp auto-connect is disabled/);
  assert.match(demo, /credential-free local review/);
});

test('demo cors allows loopback dev ports without weakening production vercel rules', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/index.ts'), 'utf8');
  assert.match(source, /isDemoMode\(\)[\s\S]*?url\.hostname === 'localhost'/);
  assert.match(source, /startsWith\('whatsappautomation-'\)[\s\S]*?endsWith\('-srikrishnadevelopers-projects\.vercel\.app'\)/);
});

test('backend can serve a production frontend build when present', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/index.ts'), 'utf8');
  assert.match(source, /express\.static\(frontendDist\)/);
  assert.match(source, /req\.path\.startsWith\('\/api\/'\)/);
  assert.match(source, /res\.sendFile\(frontendIndex\)/);
});


test('task intent accepts priority and category words before task', () => {
  const intent = detectTaskIntent('Create study task: Review the scholarship statement PDF');
  assert.equal(intent.action, 'create');
  assert.equal(intent.title, 'Review the scholarship statement PDF');
  assert.equal(intent.category, 'study');
  assert.equal(intent.priority, 'medium');
});

test('explicit demo media fixtures remain local deterministic review artifacts', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/whatsapp.ts'), 'utf8');
  assert.match(source, /Demo mode serves tiny deterministic local fixtures/);
  assert.match(source, /demo-wa-ride-audio/);
  assert.match(source, /demo-wa-retro-doc/);
  assert.match(source, /!isDemoMode\(\)[\s\S]*?return null/);
});

test('explicit demo mode can read non-sensitive seeded activity logs', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/routes/logs.ts'), 'utf8');
  assert.match(source, /isDemoMode\(\)[\s\S]*?return next\(\)/);
  assert.match(source, /Activity logs are available only to the WhatsApp session owner/);
});

test('wiki daily path uses the owner-local calendar date', () => {
  // A summary dated 2026-12-16T20:30Z is 02:00 IST on Dec 17 — the diary
  // page must land on the owner's Dec 17, not UTC's Dec 16.
  const p = wikiPathForDate('2026-12-16T20:30:00.000Z');
  assert.ok(p.includes('2026-12-17'), `expected owner-local date in path, got ${p}`);
});

test('5xx API responses do not echo internal error text', () => {
  const routesDir = path.resolve(__dirname, '..', '..', 'src/routes');
  for (const file of readdirSync(routesDir).filter(f => f.endsWith('.ts'))) {
    const source = readFileSync(path.join(routesDir, file), 'utf8');
    assert.doesNotMatch(
      source,
      /res\.status\(5\d\d\)\.json\(\{[^}]*(?:error|message|details):\s*(?:err|error)\??\.message/,
      `${file} must not expose raw internal error text in a 5xx response`
    );
    assert.doesNotMatch(
      source,
      /res\.status\(5\d\d\)\.json\(\{[^}]*(?:error|message|details):\s*['"][^'"]*['"]\s*\+\s*(?:err|error)\.message/,
      `${file} must not concatenate internal error text into a 5xx response`
    );
  }
  const chat = readFileSync(path.join(routesDir, 'chat.ts'), 'utf8');
  assert.match(chat, /denied \? error\.message : 'Chat request failed'/);
});
