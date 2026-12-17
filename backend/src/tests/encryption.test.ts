import test from 'node:test';
import assert from 'node:assert/strict';

// Encryption is the privacy core of the app — messages at rest are only as
// private as this round-trip. Previously untested.
const SECRET = 'test-secret-key-with-at-least-32-chars!!';

function withSecret<T>(fn: () => T): T {
  process.env.ENCRYPTION_SECRET = SECRET;
  try { return fn(); } finally { delete process.env.ENCRYPTION_SECRET; }
}

test('text round-trips exactly, including unicode and emoji', async () => {
  const { encryptContent, decryptContent } = await import('../services/encryption');
  withSecret(() => {
    for (const original of ['hello', 'தமிழ் உரை', 'emoji 🎉🔥 test', 'multi\nline\ncontent', '']) {
      if (!original) continue; // empty passes through unchanged by design
      const enc = encryptContent(original);
      assert.ok(enc.startsWith('enc:'), 'encrypted output carries the prefix');
      assert.notEqual(enc, original, 'ciphertext differs from plaintext');
      assert.equal(decryptContent(enc), original, `round-trip failed for: ${original.slice(0, 20)}`);
    }
  });
});

test('tampered ciphertext is detected — GCM auth tag never silently decrypts', async () => {
  const { encryptContent, decryptContent } = await import('../services/encryption');
  withSecret(() => {
    const enc = encryptContent('sensitive message');
    // flip a byte inside the ciphertext region
    const raw = Buffer.from(enc.slice(4), 'base64');
    raw[raw.length - 1] ^= 0xff;
    const tampered = 'enc:' + raw.toString('base64');
    const out = decryptContent(tampered);
    assert.notEqual(out, 'sensitive message', 'tampered content must not decrypt to the original');
  });
});

test('wrong key never yields plaintext', async () => {
  const { encryptContent, decryptContent } = await import('../services/encryption');
  const enc = withSecret(() => encryptContent('secret data'));
  process.env.ENCRYPTION_SECRET = 'a-different-key-with-at-least-32-chars!';
  try {
    const out = decryptContent(enc);
    assert.notEqual(out, 'secret data');
  } finally {
    delete process.env.ENCRYPTION_SECRET;
  }
});

test('binary media round-trips and tamper returns null', async () => {
  const { encryptBinaryContent, decryptBinaryContent } = await import('../services/encryption');
  withSecret(() => {
    const original = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 255, 128, 0]);
    const enc = encryptBinaryContent(original);
    assert.ok(enc.subarray(0, 4).equals(Buffer.from('ENC1')), 'binary format carries the magic');
    const dec = decryptBinaryContent(enc);
    assert.ok(dec && dec.equals(original), 'binary round-trip exact');
    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1] ^= 0xff;
    assert.equal(decryptBinaryContent(tampered), null, 'tampered binary decrypts to null');
  });
});

test('no secret configured: content passes through unchanged (backwards compatible)', async () => {
  delete process.env.ENCRYPTION_SECRET;
  const { encryptContent, decryptContent } = await import('../services/encryption');
  assert.equal(encryptContent('plain'), 'plain');
  assert.equal(decryptContent('plain'), 'plain');
});

test('short secret is rejected loudly — silent weak keys are worse than none', async () => {
  process.env.ENCRYPTION_SECRET = 'too-short';
  try {
    const { encryptContent } = await import('../services/encryption');
    assert.throws(() => encryptContent('data'), /at least 32 characters/);
  } finally {
    delete process.env.ENCRYPTION_SECRET;
  }
});
