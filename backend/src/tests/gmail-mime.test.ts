import { describe, it } from 'node:test';
import assert from 'node:assert';
import { extractTextBody } from '../services/gmail-service';

const b64url = (s: string) => Buffer.from(s, 'utf-8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = (mimeType: string, text?: string, parts?: any[]) => ({
  mimeType,
  body: text !== undefined ? { data: b64url(text), size: text.length } : { size: 0 },
  ...(parts ? { parts } : {}),
});
const pay = (payload: any) => payload;

describe('extractTextBody MIME walk', () => {
  it('direct non-multipart body', () => {
    assert.strictEqual(extractTextBody(pay({ body: { data: b64url('hello'), size: 5 }, headers: [] }) as any), 'hello');
  });

  it('direct non-multipart html strips tags like nested html fallback', () => {
    const payload = { mimeType: 'text/html', body: { data: b64url('<p>direct <b>html</b></p>'), size: 30 }, headers: [] };
    assert.strictEqual(extractTextBody(pay(payload) as any), 'direct html');
  });

  it('flat multipart picks text/plain over html', () => {
    const payload = { headers: [], body: { size: 0 }, parts: [part('text/html', '<b>html</b>'), part('text/plain', 'plain')] };
    assert.strictEqual(extractTextBody(pay(payload) as any), 'plain');
  });

  it('deep nesting: mixed > related > alternative > plain (newsletter shape)', () => {
    const payload = { headers: [], body: { size: 0 }, parts: [
      part('multipart/related', undefined, [
        part('multipart/alternative', undefined, [part('text/plain', 'deep plain')]),
      ]),
    ]};
    assert.strictEqual(extractTextBody(pay(payload) as any), 'deep plain');
  });

  it('html fallback strips tags when no plain exists at depth', () => {
    const payload = { headers: [], body: { size: 0 }, parts: [
      part('multipart/alternative', undefined, [part('text/html', '<p>only <b>html</b></p>')]),
    ]};
    assert.strictEqual(extractTextBody(pay(payload) as any), 'only html');
  });

  it('empty when nothing decodable', () => {
    const payload = { headers: [], body: { size: 0 }, parts: [part('application/pdf', undefined)] };
    assert.strictEqual(extractTextBody(pay(payload) as any), '');
  });
});

import { getHeader, parseFromHeader } from '../services/gmail-service';

describe('gmail header parsing contracts', () => {
  it('getHeader is case-insensitive per RFC 5322', () => {
    const headers = [{ name: 'Subject', value: 'Hello' }, { name: 'FROM', value: 'a@b.c' }];
    assert.strictEqual(getHeader(headers as any, 'subject'), 'Hello');
    assert.strictEqual(getHeader(headers as any, 'from'), 'a@b.c');
    assert.strictEqual(getHeader(headers as any, 'missing'), '');
  });

  it('parseFromHeader extracts display name and address', () => {
    assert.deepStrictEqual(parseFromHeader('Jane Doe <jane@example.com>'), { name: 'Jane Doe', email: 'jane@example.com' });
  });

  it('parseFromHeader strips quotes from display names', () => {
    assert.deepStrictEqual(parseFromHeader('"Doe, Jane" <jane@example.com>'), { name: 'Doe, Jane', email: 'jane@example.com' });
  });

  it('parseFromHeader falls back to bare address', () => {
    assert.deepStrictEqual(parseFromHeader('jane@example.com'), { name: 'jane@example.com', email: 'jane@example.com' });
  });
});
