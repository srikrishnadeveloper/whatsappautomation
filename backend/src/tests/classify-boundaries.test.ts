/**
 * Word-boundary matching pins for the rule-based classifier.
 * Substring matching produced systematic false positives; these adversarial
 * probes pin the boundary behavior in both directions.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyMessage } from '../routes/classify';

test('substring false-positive class extinguished end-to-end', () => {
  // "broken" contains "ok" — before the boundary fix this classified as
  // ignore at 0.9 confidence and the breakage report was silently dropped.
  const broken = classifyMessage('the projector in room 4 is broken and needs replacement');
  assert.notEqual(broken.category, 'ignore', '"ok" inside "broken" must not trigger ignore');
  // "know" contains "now" — before the fix every "I don\'t know" was urgent.
  const know = classifyMessage('i don\'t know what time the event starts honestly');
  assert.notEqual(know.priority, 'urgent', '"now" inside "know" must not trigger urgency');
  assert.equal(know.keywords_matched.includes('now'), false);
  // "latest" contains "test" — before the fix it matched the study keyword.
  const latest = classifyMessage('here are the latest updates for everyone');
  assert.equal(latest.keywords_matched.includes('test'), false, '"test" inside "latest" must not match');
});

test('legitimate whole-word matches survive end-to-end', () => {
  const okMsg = classifyMessage('ok sounds good see you then friend');
  assert.equal(okMsg.keywords_matched.includes('ok'), true);
  const urgentMsg = classifyMessage('send the report now this is urgent deadline today');
  assert.equal(urgentMsg.priority, 'urgent');
});

test('multi-word phrases match with flexible internal whitespace', () => {
  assert.equal(classifyMessage('good morning everyone').keywords_matched.includes('good morning'), true);
  assert.equal(classifyMessage('good  morning').keywords_matched.includes('good morning'), true, 'double space tolerated');
  assert.equal(classifyMessage('goodmorning').keywords_matched.includes('good morning'), false);
});
