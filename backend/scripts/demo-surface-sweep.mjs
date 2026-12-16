// Demo-surface sweep v2: exact endpoints the frontend uses, in demo mode.
const base = 'http://localhost:8099';
const results = [];
async function probe(method, path, { expect = [200], body } = {}) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    let res;
    try {
    res = await fetch(`${base}${path}`, {
      signal: ctrl.signal,
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    } finally { clearTimeout(timer); }
    let parsed = null;
    // SSE streams never terminate — don't try to read them as JSON
    const ctype = res.headers.get('content-type') || '';
    if (!ctype.includes('text/event-stream')) {
      try { parsed = await Promise.race([res.json(), new Promise((_, rej) => setTimeout(() => rej(new Error('body timeout')), 4000))]); } catch {}
    }
    const ok = expect.includes(res.status);
    results.push({ ok, path, status: res.status, note: res.status >= 500 ? 'SERVER ERROR' : (ok ? '' : `expected ${expect.join('/')}`) });
    return { status: res.status, body: parsed };
  } catch (e) {
    results.push({ ok: false, path, status: 0, note: e.message });
    return { status: 0, body: null };
  }
}

// exact frontend-called GET endpoints
await probe('GET', '/api/health');
await probe('GET', '/api/messages');
await probe('GET', '/api/stats');
await probe('GET', '/api/stats/timeline?days=7');
await probe('GET', '/api/stats/top-senders?limit=8');
await probe('GET', '/api/actions');
await probe('GET', '/api/actions/stats');
await probe('GET', '/api/logs');
await probe('GET', '/api/daily-summary');
await probe('GET', '/api/daily-summary/week');
await probe('GET', '/api/whatsapp/status');
await probe('GET', '/api/whatsapp/logs');
await probe('GET', '/api/privacy/blocked');
await probe('GET', '/api/gmail/status');
await probe('GET', '/api/gmail/messages', { expect: [200, 400, 404] });
await probe('GET', '/api/chat/history?sessionId=demo-session', { expect: [200, 403, 404] }); // 403 = correctly refused unknown/forged session
await probe('GET', '/api/chat/sessions', { expect: [200, 404] });
await probe('GET', '/api/chat/models', { expect: [200, 404] });
await probe('GET', '/api/wiki-export/daily', { expect: [200, 400] });
// SSE endpoints — just verify they respond (200 stream or clean error)
await probe('GET', '/api/whatsapp/events', { expect: [200, 401] });
// POST endpoints judges might hit
await probe('POST', '/api/search', { body: { query: 'payment' } });
await probe('POST', '/api/classify', { body: { content: 'buy milk tomorrow' } });

const fails = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${String(r.status).padEnd(4)} ${r.path}${r.note ? ' — ' + r.note : ''}`);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 1 : 0);
