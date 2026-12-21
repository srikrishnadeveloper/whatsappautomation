/**
 * Oracles for the web-search trigger heuristic (services/web-search.ts).
 *
 * Why pinned: needsWebSearch decides whether a user query burns a live
 * web-grounded AI call. Over-triggering is direct money spent on queries the
 * local data could answer; under-triggering means "what's the latest news"
 * gets a stale non-answer. The sharpest contract: questions about the user's
 * OWN messages must NEVER leave the product — "what is the message from Priya"
 * is a local-data question, and routing it to the public web both leaks intent
 * and guarantees a useless answer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { needsWebSearch } from '../services/web-search';

test('explicit search requests trigger', () => {
  assert.equal(needsWebSearch('search the web for tesla stock price'), true);
  assert.equal(needsWebSearch('google the weather in chennai'), true);
});

test('current-events questions trigger', () => {
  assert.equal(needsWebSearch("what's the latest news about the elections"), true);
  assert.equal(needsWebSearch('current price of gold'), true);
});

test('questions about the user\'s OWN messages must never go to the web', () => {
  assert.equal(needsWebSearch('what is the latest message from Priya'), false);
  assert.equal(needsWebSearch('what did I receive in my inbox today'), false);
  assert.equal(needsWebSearch('summarize my whatsapp chats'), false);
});

test('task-management queries stay local', () => {
  assert.equal(needsWebSearch('show my pending tasks'), false);
  assert.equal(needsWebSearch('what meetings do I have this week'), false);
});

test('short factual lookups trigger', () => {
  assert.equal(needsWebSearch('what is the capital of Australia'), true);
});
