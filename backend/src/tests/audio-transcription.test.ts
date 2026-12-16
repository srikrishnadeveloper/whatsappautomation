import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAudioWithGemini } from '../services/ai-classifier';

// Without a Gemini API key configured in the test environment the vision
// model is not initialized, so every call must resolve to the safe fallback
// rather than throwing — message ingestion must never break because
// transcription is unavailable.

test('audio analysis returns fallback without API key (ogg)', async () => {
  const result = await analyzeAudioWithGemini(Buffer.from('fake-audio'), 'audio/ogg; codecs=opus');
  assert.equal(result.transcript, '');
  assert.equal(result.combinedContent, '[Voice note - transcription unavailable]');
  assert.equal(result.hasActionableContent, false);
  // codec parameters must be stripped from the mime type
  assert.equal(result.mimeType, 'audio/ogg');
});

test('audio analysis handles empty/default mime type', async () => {
  const result = await analyzeAudioWithGemini(Buffer.from('fake-audio'), '');
  assert.equal(result.mimeType, 'audio/ogg');
  assert.equal(result.transcript, '');
});

test('audio analysis never throws on arbitrary input', async () => {
  const result = await analyzeAudioWithGemini(Buffer.alloc(0), 'application/octet-stream');
  assert.equal(result.transcript, '');
  assert.ok(typeof result.summary === 'string');
});
