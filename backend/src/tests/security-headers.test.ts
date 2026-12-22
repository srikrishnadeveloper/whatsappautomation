import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

test('combined frontend CSP names exact connect surfaces without health self-polling', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/index.ts'), 'utf8');
  assert.match(source, /helmet\.contentSecurityPolicy\.getDefaultDirectives\(\)/);
  assert.match(source, /'connect-src': \["'self'", 'https:\/\/fonts\.googleapis\.com', 'https:\/\/fonts\.gstatic\.com', 'https:\/\/\*\.supabase\.co'\]/);
  assert.match(source, /'font-src': \["'self'", 'https:\/\/fonts\.gstatic\.com', 'data:'\]/);
  assert.match(source, /'frame-src': \["'none'"\]/);
});

test('whatsapp service has no Render health self-ping scheduler', () => {
  const source = readFileSync(path.resolve(__dirname, '..', '..', 'src/services/whatsapp-integrated.ts'), 'utf8');
  assert.equal(/selfPing|startSelfPing|stopSelfPing|RENDER_EXTERNAL_URL/.test(source), false);
  assert.match(source, /startReconnectWatchdog\(\)/);
  assert.match(source, /keepAliveIntervalMs: 15000/);
});
