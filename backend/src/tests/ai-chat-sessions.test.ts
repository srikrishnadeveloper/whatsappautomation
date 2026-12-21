/**
 * Chat session isolation and model-preference contracts. Chat history is
 * private message data — ownership checks must fail CLOSED, and a session
 * or model preference must never leak across users.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  createSession, listSessions, renameSession, deleteSession,
  setUserModel, getUserModel, AVAILABLE_MODELS,
} from '../services/ai-chat';

const UA = 'chat-test-user-a';
const UB = 'chat-test-user-b';

test('sessions list is per-user — no cross-user visibility', () => {
  const s = createSession(UA, 'private chat');
  const mine = listSessions(UA).map(x => x.sessionId);
  const theirs = listSessions(UB).map(x => x.sessionId);
  assert.ok(mine.includes(s.sessionId), 'owner sees the session');
  assert.ok(!theirs.includes(s.sessionId), 'other users must not');
});

test('renameSession rejects a different user', () => {
  const s = createSession(UA, 'original');
  assert.strictEqual(renameSession(s.sessionId, 'hijacked', UB), false, 'cross-user rename must fail');
  assert.strictEqual(listSessions(UA).find(x => x.sessionId === s.sessionId)?.title, 'original');
});

test('renameSession fails closed without a userId', () => {
  const s = createSession(UA, 'original2');
  assert.strictEqual(renameSession(s.sessionId, 'anon-rename'), false, 'missing userId is not a wildcard');
});

test('deleteSession fails closed without a userId and cross-user', async () => {
  const s = createSession(UA, 'to-delete');
  assert.strictEqual(await deleteSession(s.sessionId), false, 'anonymous delete must fail');
  assert.strictEqual(await deleteSession(s.sessionId, UB), false, 'cross-user delete must fail');
  assert.ok(listSessions(UA).some(x => x.sessionId === s.sessionId), 'session survives both attacks');
  assert.strictEqual(await deleteSession(s.sessionId, UA), true, 'owner delete succeeds');
  assert.ok(!listSessions(UA).some(x => x.sessionId === s.sessionId), 'session gone after owner delete');
});

test('deleteSession rejects unknown and already-deleted sessions truthfully', async () => {
  assert.strictEqual(await deleteSession('chat-test-no-such-session', UA), false, 'unknown delete must not report success');
  const s = createSession(UA, 'delete-once');
  assert.strictEqual(await deleteSession(s.sessionId, UA), true, 'first owner delete succeeds');
  assert.strictEqual(await deleteSession(s.sessionId, UA), false, 'repeat delete must not report fresh success');
});

test('model preference rejects unknown models and stays per-user', () => {
  const valid = AVAILABLE_MODELS[0].id;
  assert.strictEqual(setUserModel(UA, valid), true);
  assert.strictEqual(getUserModel(UA), valid);
  assert.strictEqual(setUserModel(UA, 'gpt-99-fictional'), false, 'unknown model rejected');
  assert.strictEqual(getUserModel(UA), valid, 'rejection must not clobber the valid preference');
  assert.notStrictEqual(getUserModel(UB), valid, 'preference must not leak across users');
});
