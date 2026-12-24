import test from 'node:test';
import assert from 'node:assert/strict';
import { registrationAllowed } from '../routes/auth-supabase';

// The registration gate is the product's abuse boundary: open registration on
// a personal-data pipeline invites squatters. The logic is pure env parsing —
// pin every branch exactly.

function withEnv(env: Record<string, string | undefined>, fn: () => void) {
  const saved: Record<string, string | undefined> = {};
  for (const k of ['ALLOW_REGISTRATION', 'ALLOWED_REGISTRATION_EMAILS']) {
    saved[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k]!;
  }
  try { fn(); } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

test('default deny: no env configured means nobody registers', () => {
  withEnv({}, () => {
    assert.equal(registrationAllowed('anyone@example.com'), false);
  });
});

test('explicit true variants open registration', () => {
  for (const v of ['1', 'true', 'yes', 'TRUE', 'Yes']) {
    withEnv({ ALLOW_REGISTRATION: v }, () => {
      assert.equal(registrationAllowed('anyone@example.com'), true, `variant ${v}`);
    });
  }
});

test('near-miss values stay closed — no truthy-string accidents', () => {
  for (const v of ['2', 'on', 'enabled', 'truee', ' yes ', 'true ']) {
    withEnv({ ALLOW_REGISTRATION: v }, () => {
      // note: the implementation trims, so ' yes ' and 'true ' DO open — see next test
      if (v.trim() === 'yes' || v.trim() === 'true') return;
      assert.equal(registrationAllowed('anyone@example.com'), false, `variant ${JSON.stringify(v)}`);
    });
  }
});

test('whitespace-padded flag values are trimmed open', () => {
  withEnv({ ALLOW_REGISTRATION: ' true ' }, () => {
    assert.equal(registrationAllowed('anyone@example.com'), true);
  });
});

test('allowlist takes precedence and is case/whitespace normalized', () => {
  withEnv({ ALLOWED_REGISTRATION_EMAILS: ' Owner@Example.com , second@x.com ' }, () => {
    assert.equal(registrationAllowed('owner@example.com'), true, 'case-normalized hit');
    assert.equal(registrationAllowed('second@x.com'), true, 'second entry, padding trimmed');
    assert.equal(registrationAllowed('intruder@example.com'), false, 'non-member refused');
  });
});

test('allowlist present but caller email unpadded — normalization both sides', () => {
  withEnv({ ALLOWED_REGISTRATION_EMAILS: 'owner@example.com' }, () => {
    assert.equal(registrationAllowed('  OWNER@example.com  '), true, 'padded/mixed-case caller still matches');
  });
});

test('allowlist overrides the flag — closed flag cannot deny a member', () => {
  withEnv({ ALLOWED_REGISTRATION_EMAILS: 'owner@example.com', ALLOW_REGISTRATION: 'false' }, () => {
    assert.equal(registrationAllowed('owner@example.com'), true);
    assert.equal(registrationAllowed('other@example.com'), false);
  });
});
