/**
 * Browser-local demo regression pin.
 *
 * The demo is a full reimplementation of the API contract — exactly the
 * surface where parity drift bites (see the RTLMS demo/backend divergence
 * class). These pins lock the fixtures, the arithmetic, the write path, and
 * above all the honesty contracts.
 */
import { describe, it, expect, beforeEach } from 'vitest'

// minimal localStorage shim for node
const store = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
}
;(globalThis as any).window = { location: { origin: 'http://localhost' } }

import { demoHandle, isBrowserDemoActive, activateBrowserDemo, deactivateBrowserDemo } from '../browserDemo'

// local mirror of the demo's dateInDays — test-side, same local-calendar arithmetic
function dateInDays(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

beforeEach(() => {
  store.clear()
  activateBrowserDemo()
})

async function json(res: Response) {
  return res.json()
}

describe('activation contract', () => {
  it('is inactive by default and visitor-activated', () => {
    deactivateBrowserDemo()
    expect(isBrowserDemoActive()).toBe(false)
    activateBrowserDemo()
    expect(isBrowserDemoActive()).toBe(true)
  })
})

describe('messages surface', () => {
  it('serves the deterministic fixture with the documented shape', async () => {
    const res = demoHandle('/api/messages?limit=100')!
    const body = await json(res)
    expect(body.success).toBe(true)
    expect(body.data.length).toBe(10)
    expect(body.pagination.total).toBe(10)
    const priya = body.data.find((m: any) => m.sender === 'Priya Raman')
    expect(priya).toBeTruthy()
    expect(priya.priority).toBe('urgent')
    expect(priya.classification).toBe('work')
  })

  it('filters by classification exactly', async () => {
    const res = demoHandle('/api/messages?classification=work')!
    const body = await json(res)
    expect(body.data.every((m: any) => m.classification === 'work')).toBe(true)
    expect(body.pagination.total).toBeGreaterThan(0)
  })

  it('returns 404 for unknown message ids — never a fabricated record', async () => {
    const res = demoHandle('/api/messages/nonexistent-id')!
    expect(res.status).toBe(404)
  })
})

describe('stats arithmetic', () => {
  it('overview counts are internally consistent with the fixture', async () => {
    const res = demoHandle('/api/stats')!
    const body = await json(res)
    const ov = body.data.overview
    expect(ov.total_messages).toBe(10)
    expect(ov.tasks_created).toBe(8)
    // classification buckets must sum to the total — no phantom rows
    const sum = Object.values(body.data.by_classification as Record<string, number>).reduce((a, b) => a + b, 0)
    expect(sum).toBe(ov.total_messages)
  })

  it('timeline covers the requested window with exact day rows', async () => {
    const res = demoHandle('/api/stats/timeline?days=7')!
    const body = await json(res)
    expect(body.data.length).toBe(7)
    for (const row of body.data) {
      // Backend truth (stats-hybrid /timeline): rows carry exactly
      // {date, total, work, study, ignore} — personal/other derive by
      // subtraction chart-side. total >= the sum of the named facets.
      expect(Object.keys(row).sort()).toEqual(['date', 'ignore', 'study', 'total', 'work'])
      expect(row.total).toBeGreaterThanOrEqual(row.work + row.study + row.ignore)
    }
  })
})

describe('task write path', () => {
  it('completing a task persists and stamps completedAt', async () => {
    const list = await json(demoHandle('/api/actions')!)
    const target = list.data.find((a: any) => a.title.includes('payment-retry'))
    const patch = demoHandle(`/api/actions/${target.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed' }),
    })!
    const updated = await json(patch)
    expect(updated.success).toBe(true)
    expect(updated.data.completedAt).toBeTruthy()
    // survives a fresh read — the localStorage round trip
    const reread = await json(demoHandle('/api/actions')!)
    const again = reread.data.find((a: any) => a.id === target.id)
    expect(again.status).toBe('completed')
  })

  it('completing a recurring task spawns the next instance', async () => {
    const list = await json(demoHandle('/api/actions')!)
    const before = list.data.length
    const recur = list.data.find((a: any) => a.recurrence === 'daily')
    demoHandle(`/api/actions/${recur.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) })
    const after = await json(demoHandle('/api/actions')!)
    expect(after.data.length).toBe(before + 1)
    const spawned = after.data.find((a: any) => a.title === recur.title && a.status === 'pending' && a.id !== recur.id)
    expect(spawned).toBeTruthy()
    expect(spawned.dueDate > recur.dueDate).toBe(true)
  })

  it('returns 404 for unknown task ids — honest no-op refusal', async () => {
    const res = demoHandle('/api/actions/nonexistent', { method: 'PATCH', body: '{}' })!
    expect(res.status).toBe(404)
  })
})

describe('chat honesty', () => {
  it('the demo chat discloses keyword-only answering in every response', async () => {
    const res = demoHandle('/api/chat/stream', { method: 'POST', body: JSON.stringify({ message: 'insurance' }) })!
    const text = await res.text()
    expect(text).toContain('data: ')
    // deltas chunk mid-phrase — reassemble the stream before asserting content
    const reassembled = [...text.matchAll(/data: (\{.*?\})\n\n/gs)]
      .map((m) => { try { return JSON.parse(m[1]).delta || '' } catch { return '' } })
      .join('')
    expect(reassembled).toContain('not AI synthesis')
    // parity with the live product's offline path: extractive composition,
    // not the loose 'Found N messages' of the legacy search fallback
    expect(reassembled).toContain('direct evidence')
    expect(reassembled).toContain('extractive evidence rather than a generated summary')
    expect(res.headers.get('content-type')).toBe('text/event-stream')
  })

  it('zero-hit searches report honestly through the stream', async () => {
    const res = demoHandle('/api/chat/stream', { method: 'POST', body: JSON.stringify({ message: 'zzz-no-such-thing' }) })!
    const text = await res.text()
    expect(text).toContain("couldn't find direct message evidence")
  })

  it('privacy list is honestly empty in demo — success with zero rows, not a swallowed error', async () => {
    const res = demoHandle('/api/privacy/blocked')!
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.data).toEqual([])
    // writes are honest refusals, never fabricated success
    const write = demoHandle('/api/privacy/blocked', { method: 'POST', body: JSON.stringify({ jid: 'x@s.whatsapp.net' }) })!
    expect(write.status).toBe(501)
  })

  it('chat session write-paths port the backend contract — validation, honest 403s, rename', async () => {
    // create with explicit invalid title refuses
    const bad = demoHandle('/api/chat/sessions', { method: 'POST', body: JSON.stringify({ title: '  ' }) })!
    expect(bad.status).toBe(400)
    // create default uses the backend default title
    const created = await json(demoHandle('/api/chat/sessions', { method: 'POST', body: '{}' })!)
    expect(created.data.title).toBe('New Chat')
    // rename works and persists
    const sid = created.data.sessionId
    const rename = demoHandle(`/api/chat/sessions/${sid}`, { method: 'PATCH', body: JSON.stringify({ title: 'Release planning' }) })!
    expect(rename.status).toBe(200)
    const list = await json(demoHandle('/api/chat/sessions')!)
    expect(list.data.find((s: any) => s.sessionId === sid).title).toBe('Release planning')
    // deleting/renaming the unknown refuses — never a silent no-op
    const ghost = demoHandle('/api/chat/sessions/ghost-id', { method: 'DELETE' })!
    expect(ghost.status).toBe(403)
    const ghostRename = demoHandle('/api/chat/sessions/ghost-id', { method: 'PATCH', body: JSON.stringify({ title: 'x' }) })!
    expect(ghostRename.status).toBe(403)
    // deleting the real one succeeds and is gone
    expect(demoHandle(`/api/chat/sessions/${sid}`, { method: 'DELETE' })!.status).toBe(200)
    const after = await json(demoHandle('/api/chat/sessions')!)
    expect(after.data.some((s: any) => s.sessionId === sid)).toBe(false)
  })

  it('runtime logs are honestly empty and clearable — never a 501 in the clear sweep', async () => {
    const res = demoHandle('/api/logs')!
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.data).toEqual([])
    expect(body.count).toBe(0)
    const del = demoHandle('/api/logs', { method: 'DELETE' })!
    expect(del.status).toBe(200)
  })

  it('wiki-export produces real privacy-preserving markdown and refuses writes honestly', async () => {
    const res = demoHandle('/api/wiki-export/daily', {
      method: 'POST',
      body: JSON.stringify({ includeSenders: true, includeTasks: true }),
    })!
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.success).toBe(true)
    const md: string = body.data.markdown
    // structure: frontmatter, narrative, privacy note, statistics
    expect(md).toContain('title: "WhatsApp Daily Summary')
    expect(md).toContain('## Statistics')
    expect(md).toContain('raw message bodies are intentionally omitted')
    expect(body.data.path).toMatch(/^wiki\/personal\/whatsapp-daily-\d{4}-\d{2}-\d{2}\.md$/)
    expect(body.data.written).toBe(false)
    // statistics match the digest source-of-truth for the same day
    const digest = await json(demoHandle('/api/daily-summary')!)
    expect(md).toContain(`| Messages | ${digest.data.stats.totalMessages} |`)
    expect(md).toContain(`| Conversations | ${digest.data.stats.totalSenders} |`)
    // privacy boundary: no raw fixture message body leaks into the markdown
    const msgs = await json(demoHandle('/api/messages')!)
    for (const m of msgs.data.slice(0, 5)) {
      if (m.content && m.content.length > 12) expect(md).not.toContain(m.content)
    }
    // write mode honestly refuses — never a fake commit URL
    const writeRes = demoHandle('/api/wiki-export/daily', { method: 'POST', body: JSON.stringify({ write: true }) })!
    expect(writeRes.status).toBe(503)
    const writeBody = await json(writeRes)
    expect(writeBody.success).toBe(false)
  })

  it('gmail status+sync port the backend demo-mode contract exactly', async () => {
    const status = await json(demoHandle('/api/gmail/status')!)
    expect(status.data.connected).toBe(true)
    expect(status.data.email).toBe('demo@mindline.local') // obviously-demo, non-routable identity
    const sync = await json(demoHandle('/api/gmail/sync', { method: 'POST' })!)
    expect(sync.data.demo).toBe(true)
    expect(sync.data.synced).toBe(0) // honest no-op, never a fake sync count
  })

  it('connect theater cannot run in demo — the fabrication class is structurally excluded', async () => {
    // The Connect page's poll-loop ("Initializing WhatsApp connection...")
    // can never succeed without a backend; running it in demo would present
    // impossible functionality as in-progress. Source contract pin: the
    // handler short-circuits on the demo flag before any of the theater.
    const fs = await import('fs')
    const page = fs.readFileSync(new URL('../../pages/Connect.tsx', import.meta.url), 'utf8')
    const handlerStart = page.indexOf('const handleConnect = async')
    const theaterStart = page.indexOf('Connecting to server...')
    expect(handlerStart).toBeGreaterThan(-1)
    const shortCircuit = page.indexOf('if (browserDemoActive) return', handlerStart)
    expect(shortCircuit).toBeGreaterThan(-1)
    expect(shortCircuit).toBeLessThan(theaterStart)
    expect(page).toContain('disabled={actionLoading || serverWaking || browserDemoActive}')
  })

  it('clear endpoints empty collections honestly — implemented, never silently failing', async () => {
    // route-ordering proof: /api/messages/clear is not swallowed by the :id matcher
    const res = demoHandle('/api/messages/clear', { method: 'DELETE' })!
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.success).toBe(true)
    expect(typeof body.count).toBe('number')
    const after = await json(demoHandle('/api/messages')!)
    expect(after.data.length).toBe(0)
    const ares = demoHandle('/api/actions/clear', { method: 'DELETE' })!
    expect(ares.status).toBe(200)
    const alist = await json(demoHandle('/api/actions')!)
    expect(alist.data.length).toBe(0)
  })

  it('recurrence rollforward: completing a week-late daily task spawns a FUTURE instance, never an overdue one', async () => {
    // Backend parity (recurrence.ts): roll forward in whole intervals until
    // the next occurrence is in the future. The first demo implementation
    // added one interval to the original due date — completing a late task
    // spawned an already-overdue instance.
    demoHandle('/api/actions', { method: 'POST', body: JSON.stringify({ title: 'late recurring', dueDate: dateInDays(-6), recurrence: 'daily' }) })
    const list1 = await json(demoHandle('/api/actions')!)
    const late = list1.data.find((a: any) => a.title === 'late recurring')
    demoHandle(`/api/actions/${late.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) })
    const list2 = await json(demoHandle('/api/actions')!)
    const spawn = list2.data.find((a: any) => a.spawnedFromId === late.id)
    expect(spawn).toBeTruthy()
    expect(spawn.dueDate > dateInDays(0)).toBe(true)
    expect(spawn.dueDate).toBe(dateInDays(1))
  })

  it('despawn on uncomplete retracts the untouched spawn — but never an edited one', async () => {
    demoHandle('/api/actions', { method: 'POST', body: JSON.stringify({ title: 'recurring-x', dueDate: dateInDays(0), recurrence: 'weekly' }) })
    const list1 = await json(demoHandle('/api/actions')!)
    const parent = list1.data.find((a: any) => a.title === 'recurring-x')
    demoHandle(`/api/actions/${parent.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) })
    let list2 = await json(demoHandle('/api/actions')!)
    const spawn = list2.data.find((a: any) => a.spawnedFromId === parent.id)
    expect(spawn).toBeTruthy()
    expect(spawn.createdAt).toBe(spawn.updatedAt)
    // uncomplete → spawn retracted
    demoHandle(`/api/actions/${parent.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'pending' }) })
    list2 = await json(demoHandle('/api/actions')!)
    expect(list2.data.find((a: any) => a.spawnedFromId === parent.id)).toBeFalsy()
    // but an EDITED spawn is visitor data — re-complete, edit spawn, uncomplete: spawn survives
    demoHandle(`/api/actions/${parent.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) })
    list2 = await json(demoHandle('/api/actions')!)
    const spawn2 = list2.data.find((a: any) => a.spawnedFromId === parent.id)
    demoHandle(`/api/actions/${spawn2.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'visitor edited this' }) })
    demoHandle(`/api/actions/${parent.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'pending' }) })
    list2 = await json(demoHandle('/api/actions')!)
    expect(list2.data.find((a: any) => a.id === spawn2.id)).toBeTruthy()
  })

  it('re-complete dedup: series never duplicates even when the spawn was edited', async () => {
    demoHandle('/api/actions', { method: 'POST', body: JSON.stringify({ title: 'dedup-check', dueDate: dateInDays(0), recurrence: 'daily' }) })
    let list = await json(demoHandle('/api/actions')!)
    const parent = list.data.find((a: any) => a.title === 'dedup-check')
    demoHandle(`/api/actions/${parent.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) })
    list = await json(demoHandle('/api/actions')!)
    const spawn = list.data.find((a: any) => a.spawnedFromId === parent.id)
    // edit the spawn (blocks despawn), uncomplete parent, re-complete — dedup must suppress a second spawn
    demoHandle(`/api/actions/${spawn.id}`, { method: 'PATCH', body: JSON.stringify({ description: 'touched' }) })
    demoHandle(`/api/actions/${parent.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'pending' }) })
    demoHandle(`/api/actions/${parent.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) })
    list = await json(demoHandle('/api/actions')!)
    const spawns = list.data.filter((a: any) => a.spawnedFromId === parent.id)
    expect(spawns.length).toBe(1)
  })

  it('inbox search spans indexed metadata — pdf filename and transcript words match', async () => {
    // Backend parity: the live product's search blob includes document
    // filenames and media transcripts. 'retro' appears only in the Sprint
    // Bot PDF filename; 'toolkit' only in the voice-note transcript.
    const byDoc = await json(demoHandle('/api/messages?search=retro')!)
    expect(byDoc.data.some((m: any) => m.sender === 'Sprint Bot')).toBe(true)
    const byTranscript = await json(demoHandle('/api/messages?search=toolkit')!)
    expect(byTranscript.data.some((m: any) => m.sender === 'Vishal')).toBe(true)
  })

  it('stopwords never drive matching — parity with the backend offline path', async () => {
    // 'what did X say about the Y' reduces to content words only; a query of
    // pure stopwords must match nothing rather than everything.
    const res = demoHandle('/api/chat/stream', { method: 'POST', body: JSON.stringify({ message: 'what did you say about the' }) })!
    const text = await res.text()
    expect(text).toContain("couldn't find direct message evidence")
  })

  it('hit-count ranking: the multi-keyword match outranks incidental single hits', async () => {
    const res = demoHandle('/api/chat/stream', { method: 'POST', body: JSON.stringify({ message: 'priya release freeze' }) })!
    const text = await res.text()
    const done = [...text.matchAll(/data: (\{.*?\})\n\n/gs)]
      .map((m) => { try { return JSON.parse(m[1]) } catch { return {} } })
      .find((c) => c.done)
    expect(done).toBeTruthy()
    expect(done.sources.length).toBeGreaterThan(0)
    expect(done.sources[0].sender).toBe('Priya Raman')
    // backend parity: sources are capped at 5, never the loose 8 the first
    // demo implementation emitted
    expect(done.sources.length).toBeLessThanOrEqual(5)
    expect(done.sources[0].matchReason).toBe('Keyword match')
    expect(done.suggestions).toContain('Summarize today')
  })

  it('sessions persist across reads — the conversation survives reload', async () => {
    demoHandle('/api/chat/stream', { method: 'POST', body: JSON.stringify({ message: 'deadline' }) })
    const sessions = await json(demoHandle('/api/chat/sessions')!)
    expect(sessions.data.length).toBe(1)
    expect(sessions.data[0].messageCount).toBe(2)
    const history = await json(demoHandle(`/api/chat/history?sessionId=${sessions.data[0].sessionId}`)!)
    expect(history.data.messages.length).toBe(2)
  })

  it('the model list never impersonates a real AI model', async () => {
    const body = await json(demoHandle('/api/chat/models')!)
    expect(body.data.currentModel).toBe('browser-local-keyword')
    expect(body.data.models[0].name).toContain('demo')
  })
})

describe('state durability', () => {
  it('self-heals parseable-but-wrong-shape state instead of crashing surfaces', async () => {
    store.set('mindline.browser-demo.state.v2', JSON.stringify({ messages: 'corrupted', noActions: true }))
    const res = demoHandle('/api/messages?limit=100')!
    const body = await json(res)
    expect(body.success).toBe(true)
    expect(body.data.length).toBe(10)
  })

  it('rebases fixtures that have drifted off today', async () => {
    demoHandle('/api/messages?limit=100') // seeds the state
    const stale = JSON.parse(store.get('mindline.browser-demo.state.v2')!)
    stale.messages = stale.messages.map((m: any) => ({ ...m, timestamp: '2020-01-01T00:00:00.000Z' }))
    store.set('mindline.browser-demo.state.v2', JSON.stringify(stale))
    const res = demoHandle('/api/stats')!
    const body = await json(res)
    expect(body.data.overview.recent_24h).toBeGreaterThan(0)
  })
})

describe('anti-fabrication contracts', () => {
  it('never claims a whatsapp connection — no real link exists in a browser demo', async () => {
    const res = demoHandle('/api/whatsapp/status')!
    const body = await json(res)
    expect(body.data.status).toBe('disconnected')
    expect(body.data.user).toBeNull()
  })
})

describe('honest degradation for unimplemented surfaces', () => {
  it('unimplemented endpoints refuse honestly — never a fabricated success, never the network', async () => {
    for (const path of ['/api/whatsapp/logs']) {
      const res = demoHandle(path)!
      expect(res.status).toBe(501)
      const body = await json(res)
      expect(body.success).toBe(false)
      expect(body.error).toContain('Not part of the browser-local demo')
    }
  })
})

describe('digest surface', () => {
  it('today digest derives from the fixture with exact arithmetic', async () => {
    const res = demoHandle('/api/daily-summary')!
    const body = await json(res)
    expect(body.success).toBe(true)
    expect(body.data.stats.totalMessages).toBeGreaterThan(0)
    expect(body.data.narrative.length).toBeGreaterThan(10)
    expect(body.data.stats.totalSenders).toBeGreaterThan(0)
    // internal consistency: categories sum to totalMessages
    const sum = Object.values(body.data.stats.categories as Record<string, number>).reduce((a, b) => a + b, 0)
    expect(sum).toBe(body.data.stats.totalMessages)
  })

  it('week view returns exactly 7 day rows ending today', async () => {
    const res = demoHandle('/api/daily-summary/week')!
    const body = await json(res)
    expect(body.data.length).toBe(7)
    const total = body.data.reduce((a: number, r: any) => a + r.messageCount, 0)
    expect(total).toBe(10)
  })
})

describe('write-path hardening', () => {
  it('PATCH never overwrites identity fields — mass-assignment refused', async () => {
    const list = await json(demoHandle('/api/actions')!)
    const target = list.data[0]
    const res = demoHandle(`/api/actions/${target.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'in_progress', id: 'forged-id', messageId: 'forged', createdAt: '1999-01-01' }),
    })!
    const body = await json(res)
    expect(body.data.id).toBe(target.id)
    expect(body.data.messageId).toBe(target.messageId)
    expect(body.data.status).toBe('in_progress')
  })

  it('PATCH refuses impossible dates — the zombie-task disease', async () => {
    const list = await json(demoHandle('/api/actions')!)
    const res = demoHandle(`/api/actions/${list.data[0].id}`, {
      method: 'PATCH',
      body: JSON.stringify({ dueDate: '2026-02-30' }),
    })!
    expect(res.status).toBe(400)
    // leap-year correctness: 2024-02-29 is real, 2026-02-29 is not
    const leap = demoHandle(`/api/actions/${list.data[0].id}`, {
      method: 'PATCH',
      body: JSON.stringify({ dueDate: '2024-02-29' }),
    })!
    expect(leap.status).toBe(200)
    const bad = demoHandle(`/api/actions/${list.data[0].id}`, {
      method: 'PATCH',
      body: JSON.stringify({ dueDate: '2026-02-29' }),
    })!
    expect(bad.status).toBe(400)
  })

  it('POST creates a task that persists and appears in listings', async () => {
    const before = (await json(demoHandle('/api/actions')!)).data.length
    const res = demoHandle('/api/actions', {
      method: 'POST',
      body: JSON.stringify({ title: 'Review the pull request', priority: 'high', tags: ['test'] }),
    })!
    expect(res.status).toBe(200)
    const after = (await json(demoHandle('/api/actions')!)).data
    expect(after.length).toBe(before + 1)
    expect(after.some((a: any) => a.title === 'Review the pull request')).toBe(true)
  })

  it('POST refuses garbage titles honestly', async () => {
    const res = demoHandle('/api/actions', { method: 'POST', body: JSON.stringify({ title: {} }) })!
    expect(res.status).toBe(400)
  })
})
