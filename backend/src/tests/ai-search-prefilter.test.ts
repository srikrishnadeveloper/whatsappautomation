/**
 * Search pre-filter scoring oracles — which messages the AI gets to see
 * determines answer quality. Pinned: media-analysis text is searchable,
 * sender-name matches outrank content-only matches, zero-match queries
 * return empty rather than noise, and the limit is respected.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { preFilterMessages } from '../services/ai-search';

function msg(overrides: Record<string, any>): any {
  return {
    sender: 'Unknown',
    content: '',
    timestamp: '2026-06-15T10:00:00Z',
    ...overrides,
  };
}

test('content match returns the matching message', () => {
  const messages = [
    msg({ sender: 'Amma', content: 'dentist appointment on tuesday' }),
    msg({ sender: 'Kumar', content: 'lunch tomorrow?' }),
  ];
  const out = preFilterMessages('dentist', messages);
  assert.equal(out.length, 1);
  assert.equal(out[0].sender, 'Amma');
});

test('sender-name matches outrank content-only matches', () => {
  const messages = [
    msg({ sender: 'Kumar', content: 'nothing relevant here' }),
    msg({ sender: 'Priya', content: 'kumar mentioned in passing' }),
  ];
  const out = preFilterMessages('kumar', messages);
  assert.equal(out[0].sender, 'Kumar', 'sender hit should outrank content mention');
});

test('image analysis text is searchable — media-aware search contract', () => {
  const messages = [
    msg({ sender: 'Amma', content: 'see this', metadata: { imageAnalysis: { description: 'a handwritten invoice for vegetables', extractedText: 'total 450 rupees' } } }),
    msg({ sender: 'Kumar', content: 'hello' }),
  ];
  const out = preFilterMessages('invoice', messages);
  assert.equal(out.length, 1);
  assert.equal(out[0].sender, 'Amma');
});

test('document analysis entities are searchable', () => {
  const messages = [
    msg({ sender: 'Bank', content: 'statement attached', metadata: { documentAnalysis: { summary: 'monthly account statement', extractedText: '', keyEntities: ['HDFC', 'savings'] } } }),
    msg({ sender: 'Kumar', content: 'hi' }),
  ];
  const out = preFilterMessages('hdfc', messages);
  assert.equal(out.length, 1);
});

test('zero matches return empty — no noise fed to the AI', () => {
  const messages = [msg({ sender: 'Amma', content: 'dentist' })];
  const out = preFilterMessages('xylophone', messages);
  assert.equal(out.length, 0);
});

test('empty query falls back to first messages up to the limit', () => {
  const messages = Array.from({ length: 80 }, (_, i) => msg({ sender: 'S', content: `message ${i}` }));
  const out = preFilterMessages('', messages);
  assert.equal(out.length, 60, 'default limit 60');
});

test('multi-term query requires only some hits — union semantics', () => {
  const messages = [
    msg({ sender: 'Amma', content: 'dentist on tuesday' }),
    msg({ sender: 'Kumar', content: 'completely unrelated' }),
  ];
  const out = preFilterMessages('dentist friday', messages);
  assert.equal(out.length, 1, 'partial term coverage still surfaces the message');
});

test('single-character-only queries fall back like empty queries — pinned behavior', () => {
  // Single-char terms are dropped as noise; when nothing survives, the
  // empty-query fallback returns recent context rather than a misleading
  // empty result. Debatable UX, but it is the deliberate contract — pinned
  // so any change is a conscious decision.
  const messages = [msg({ sender: 'Amma', content: 'a b c' })];
  const out = preFilterMessages('a b', messages);
  assert.equal(out.length, 1);
  // But a real multi-char term that matches nothing still returns empty.
  assert.equal(preFilterMessages('xy', messages).length, 0);
});

test('person-summary fallback counts only messages involving the person — never the whole store', async () => {
  const { getConversationSummary } = await import('../services/ai-search');
  const messages = [
    msg({ sender: 'Priya Raman', content: 'release freeze moved to 7 PM' }),
    msg({ sender: 'Kumar', content: 'lunch tomorrow?' }),
    msg({ sender: 'Amma', content: 'dentist on tuesday' }),
    msg({ sender: 'Vishal', content: 'weekend plans' }),
  ];
  // in the demo/test environment no Gemini model is initialised, so the
  // fallback path executes — it must report 1, not the store size 4.
  const summary = await getConversationSummary('Priya', messages);
  assert.ok(summary.includes('1 message'), `expected count 1 in: ${summary}`);
  assert.ok(!summary.includes('4 message'), `must never report the store size: ${summary}`);
});

test('person-summary fallback honest-zero for absent person', async () => {
  const { getConversationSummary } = await import('../services/ai-search');
  const messages = [msg({ sender: 'Kumar', content: 'lunch tomorrow?' })];
  const summary = await getConversationSummary('Zxqwerty', messages);
  assert.ok(summary.includes('No conversations found'), `expected honest zero in: ${summary}`);
});
