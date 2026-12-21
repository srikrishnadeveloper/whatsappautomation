/**
 * Regression pin: WhatsApp connection diagnostics may contain Boom/network or
 * library internals. They belong in server logs, not in the state object
 * exposed through /status and SSE to the browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', '..', 'src', 'services', 'whatsapp-integrated.ts'), 'utf8');

function stateBlocks(): string[] {
  const blocks: string[] = [];
  let pos = 0;
  while ((pos = src.indexOf('updateWhatsAppState({', pos)) >= 0) {
    blocks.push(src.slice(pos, pos + 500));
    pos += 20;
  }
  return blocks;
}

test('user-facing WhatsApp state never embeds raw error diagnostics', () => {
  for (const block of stateBlocks()) {
    assert.equal(block.includes('error: error.message'), false, 'outer catch must not expose raw error.message');
    assert.equal(block.includes('error: errorMessage'), false, 'disconnect path must not expose raw Boom/network detail');
    assert.equal(block.includes('(${errorMessage})'), false, 'progress text must not expose raw Boom/network detail');
  }
});

test('user-facing terminal failure copy remains actionable', () => {
  assert.match(src, /error: 'WhatsApp connection failed — please try connecting again'/);
  assert.match(src, /error: 'WhatsApp disconnected — please try connecting again'/);
});
