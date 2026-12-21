/**
 * Oracles for the rule-based fallback classifier (classifier/rule-based.ts).
 *
 * Why pinned: when the AI provider is down or unconfigured, this layered
 * heuristic is the ONLY classification logic standing between the user's
 * message stream and their task list. Its contract — noise dropped cheaply,
 * real tasks never silently ignored, deadlines surfaced — is entirely
 * behavioral, so a future "refactor" of the keyword tables or layer ordering
 * could silently flip real tasks to ignore or flood the task list with
 * pleasantries. These tests freeze the contract at both ends of the funnel.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyMessage } from '../classifier/rule-based';

test('social noise is ignored cheaply', () => {
  for (const noise of ['ok', 'thanks', 'thank you', 'lol', 'haha', '👍', 'gm']) {
    const r = classifyMessage(noise);
    assert.equal(r.category, 'ignore', `"${noise}" should be ignored, got ${r.category}`);
    assert.ok(r.confidence >= 0.8, `noise should be high-confidence ignore, got ${r.confidence}`);
  }
});

test('spam/marketing patterns are ignored', () => {
  const spam = 'CONGRATULATIONS! You have won a free prize. Click here to claim now!!!';
  const r = classifyMessage(spam);
  assert.equal(r.category, 'ignore');
});

test('short messages with zero task signals are ignored', () => {
  const r = classifyMessage('see you around');
  assert.equal(r.category, 'ignore');
});

test('real work tasks are never ignored', () => {
  const r = classifyMessage('need to submit the quarterly report to my manager by friday');
  assert.notEqual(r.category, 'ignore', 'a real work task must not be dropped');
  assert.ok(r.has_action_verb || r.keywords_matched.length > 0);
});

test('deadline-bearing messages surface deadline signals', () => {
  const r = classifyMessage('remind me to pay the electricity bill tomorrow');
  assert.notEqual(r.category, 'ignore');
  assert.ok(r.has_deadline, 'tomorrow is a deadline signal');
});

test('study tasks classify with non-ignore category', () => {
  const r = classifyMessage('finish the assignment for distributed systems class tonight');
  assert.notEqual(r.category, 'ignore');
});

test('empty and whitespace-only input is safely ignored', () => {
  for (const edge of ['', '   ', '.', '...']) {
    const r = classifyMessage(edge);
    assert.equal(r.category, 'ignore', `"${edge}" edge input should be ignored`);
  }
});

test('urgency keywords do not get dropped', () => {
  const r = classifyMessage('urgent: the server is down, need someone to check asap');
  assert.notEqual(r.category, 'ignore');
});

// ---- makeDecision routing funnel: the cost/safety contract ----
// 'ignore' is free but silent, 'create' is the product, 'review' burns an AI
// call. The critical invariants: real tasks must NEVER route to ignore, and
// obvious noise must NEVER route to review (that is money spent on nothing).
import { makeDecision } from '../classifier/rule-based';

test('high-confidence ignore never burns an AI call', () => {
  const noise = classifyMessage('ok thanks');
  assert.equal(noise.category, 'ignore');
  assert.equal(makeDecision(noise, 9), 'ignore');
});

test('urgent non-ignore classifications always create', () => {
  const synthetic = { category: 'work' as const, confidence: 0.7, keywords_matched: [], has_deadline: false, has_action_verb: false, priority: 'urgent' as const };
  assert.equal(makeDecision(synthetic, 50), 'create');
});

test('low-confidence ambiguous messages route to review, never silently drop', () => {
  const ambiguous = { category: 'personal' as const, confidence: 0.35, keywords_matched: [], has_deadline: false, has_action_verb: false, priority: 'low' as const };
  assert.equal(makeDecision(ambiguous, 30), 'review');
});

test('end-to-end funnel: a real task message creates', () => {
  const c = classifyMessage('need to submit the quarterly report to my manager by friday');
  const decision = makeDecision(c, 60);
  assert.notEqual(decision, 'ignore', 'a real task must never be silently dropped');
});

test('end-to-end funnel: plain chatter does not reach the AI', () => {
  for (const chatter of ['ok', 'lol', 'thanks', 'good night', 'see you']) {
    const c = classifyMessage(chatter);
    const d = makeDecision(c, chatter.length);
    assert.notEqual(d, 'review', `"${chatter}" routing to review would burn AI spend on noise`);
  }
});
