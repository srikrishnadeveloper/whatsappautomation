import test from 'node:test';
import assert from 'node:assert/strict';
import { rankForFallback } from '../services/ai-chat';

const mk = (id: string, sender: string, content: string, timestamp: string) => ({
  id, sender, content, timestamp,
  chat_name: null, user_id: 'u', created_at: timestamp,
  metadata: {},
} as any);

// Regression: the offline fallback used to present candidates in oldest-first
// prompt order including unmatched padding, so "what did HR ask me to do?"
// surfaced library/hackathon noise instead of the HR message.
test('fallback ranking surfaces keyword-matching messages first', () => {
  const hr = mk('m1', 'HR Team', 'Interview confirmation: final round tomorrow 10:30 AM', '2026-12-16T10:00:00Z');
  const noise1 = mk('m2', 'Library', 'Library book return reminder', '2026-12-17T09:00:00Z');
  const noise2 = mk('m3', 'Hackathon', 'Hackathon registrations close soon', '2026-12-17T11:00:00Z');

  // candidates arrive oldest-first with unmatched padding — the broken display order
  const candidates = [hr, noise1, noise2];
  const ranked = rankForFallback(['hr', 'interview'], candidates);
  assert.equal(ranked[0].id, 'm1', 'HR message must rank first');
  assert.equal(ranked.length, 1, 'unmatched padding must be excluded entirely');
});

test('more keyword hits outrank fewer, recency breaks ties', () => {
  const weak = mk('w', 'HR Team', 'hello there', '2026-12-17T09:00:00Z');
  const strongOld = mk('s1', 'HR Team', 'hr interview schedule for the hr round', '2026-12-15T09:00:00Z');
  const strongNew = mk('s2', 'HR Team', 'hr interview schedule for the hr round', '2026-12-16T09:00:00Z');

  const ranked = rankForFallback(['hr', 'interview'], [weak, strongOld, strongNew]);
  assert.equal(ranked[0].id, 's2', 'newest of the tie should lead');
  assert.equal(ranked[1].id, 's1');
  assert.equal(ranked[2].id, 'w', 'single-hit message ranks below multi-hit');
});

test('no keyword overlap yields an empty list rather than noise', () => {
  const candidates = [mk('a', 'News', 'daily digest', '2026-12-17T09:00:00Z')];
  assert.deepEqual(rankForFallback(['zebra'], candidates), []);
});

test('matches across sender, chat name, and document metadata', () => {
  const doc = {
    id: 'd1', sender: 'Prof', content: 'see attached', timestamp: '2026-12-16T10:00:00Z',
    chat_name: null, user_id: 'u', created_at: '2026-12-16T10:00:00Z',
    metadata: { documentAnalysis: { summary: 'project deadline extension notice', extractedText: '', topics: [], keyEntities: [] } },
  } as any;
  const ranked = rankForFallback(['deadline'], [doc]);
  assert.equal(ranked.length, 1, 'document-analysis text must be searchable');
});
