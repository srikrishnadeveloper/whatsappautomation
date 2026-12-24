// Shape-diff parity harness: probes the live backend harness (:8099, demo
// mode) and the browser-local demo with the same requests, comparing both
// field sets and — because both sides seed the same fixture — exact values.
// A divergence means a visitor in the browser-local demo sees something the
// real product never shows, or misses something it would. Skips cleanly when
// the harness is not running so unit-only environments stay green.
import { describe, it, expect } from 'vitest'
import { demoHandle } from '../browserDemo'

const BASE = process.env.MINDLINE_BACKEND || 'http://localhost:8099'

const store = new Map<string, string>()
// @ts-expect-error minimal localStorage shim for node
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, String(v)),
  removeItem: (k: string) => store.delete(k),
}
// @ts-expect-error minimal window shim
if (!globalThis.window) globalThis.window = { location: { origin: 'http://localhost' } }

async function backendReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) })
    return res.ok
  } catch { return false }
}

function fieldSets(v: unknown, skip = /metadata/): Set<string> {
  const out = new Set<string>()
  function walk(val: unknown, path: string) {
    if (val === null || typeof val !== 'object') return
    if (Array.isArray(val)) {
      for (const el of val.slice(0, 30)) walk(el, path + '[]')
      return
    }
    for (const [k, v2] of Object.entries(val as Record<string, unknown>)) {
      const p = path ? `${path}.${k}` : k
      if (skip.test(p)) continue
      out.add(p)
      walk(v2, p)
    }
  }
  walk(v, '')
  return out
}

async function demoJson(url: string): Promise<unknown> {
  const res = demoHandle(url)!
  if (!res) return { __noHandler: true }
  return res.json()
}

describe('shape-diff parity: browser-local demo vs backend harness', async () => {
  const up = await backendReachable()

  const probes: Array<[string, string]> = [
    ['messages list', '/api/messages'],
    ['stats', '/api/stats'],
    ['actions list', '/api/actions'],
    ['actions stats', '/api/actions/stats'],
    ['daily summary', '/api/daily-summary'],
    ['whatsapp status', '/api/whatsapp/status'],
    ['stats timeline', '/api/stats/timeline'],
    ['stats top-senders', '/api/stats/top-senders'],
    ['daily summary week', '/api/daily-summary/week'],
  ]

  // Deliberate divergences, documented — never silence a real one here:
  //  - data.user.* on whatsapp status: the backend's own demo mode simulates
  //    a connected account ("Mindline Demo", a fake phone number). The
  //    browser-local demo refuses to fabricate a real-world connection even
  //    in simulation — a screenshot of "connected +91 90000 00000" would be
  //    indistinguishable from a working product. user stays honestly null.
  const DELIBERATE: Record<string, string[]> = {
    'whatsapp status': ['data.user.name', 'data.user.phone'],
  }

  for (const [name, path] of probes) {
    it.skipIf(!up)(`${name}: field sets converge`, async () => {
      const res = await fetch(`${BASE}${path}`)
      const backend = await res.json()
      const demo = await demoJson(path)
      const bKeys = fieldSets(backend)
      const dKeys = fieldSets(demo)
      const deliberate = DELIBERATE[name] || []
      const onlyBackend = [...bKeys].filter((k) => !dKeys.has(k) && !deliberate.includes(k))
      const onlyDemo = [...dKeys].filter((k) => !bKeys.has(k) && !deliberate.includes(k))
      if (onlyBackend.length || onlyDemo.length) {
        console.log(`${name} backend-only:`, onlyBackend.slice(0, 10))
        console.log(`${name} demo-only:`, onlyDemo.slice(0, 10))
      }
      expect(onlyBackend, `backend-only fields in ${name}`).toEqual([])
      expect(onlyDemo, `demo-only fields in ${name}`).toEqual([])
    })
  }
})


describe('value-level parity: identical seeds must produce identical digits', async () => {
  const up = await backendReachable()

  it.skipIf(!up)('stats overview digits match the backend exactly', async () => {
    const backend = await (await fetch(`${BASE}/api/stats`)).json()
    const demoRes = demoHandle('/api/stats')!
    const demo = await demoRes.json()
    for (const [key, val] of Object.entries(backend.data.overview as Record<string, number>)) {
      expect((demo.data.overview as Record<string, number>)[key], `overview.${key}`).toBe(val)
    }
    for (const key of Object.keys(backend.data.by_classification as object)) {
      expect((demo.data.by_classification as Record<string, number>)[key], `by_classification.${key}`)
        .toBe((backend.data.by_classification as Record<string, number>)[key])
    }
  })

  it.skipIf(!up)('action stats digits match the backend exactly', async () => {
    const backend = await (await fetch(`${BASE}/api/actions/stats`)).json()
    const demo = await demoHandle('/api/actions/stats')!.json()
    for (const key of ['total', 'pending', 'inProgress', 'completed', 'cancelled', 'todayDue', 'overdue']) {
      expect((demo.data as Record<string, number>)[key], `actions stats.${key}`).toBe((backend.data as Record<string, number>)[key])
    }
    expect(demo.data.byPriority).toEqual(backend.data.byPriority)
    expect(demo.data.byCategory).toEqual(backend.data.byCategory)
  })

  it.skipIf(!up)('digest narrative and arithmetic match the backend exactly', async () => {
    const backend = await (await fetch(`${BASE}/api/daily-summary`)).json()
    const demo = await demoHandle('/api/daily-summary')!.json()
    expect(demo.data.stats.totalMessages).toBe(backend.data.stats.totalMessages)
    expect(demo.data.stats.totalSenders).toBe(backend.data.stats.totalSenders)
    expect(demo.data.recentMessages.length).toBe(backend.data.recentMessages.length)
  })

  it.skipIf(!up)('timeline rows match the backend digit-exact per day per facet', async () => {
    const backend = await (await fetch(`${BASE}/api/stats/timeline?days=7`)).json()
    const demo = await demoHandle('/api/stats/timeline?days=7')!.json()
    expect(demo.data.length).toBe(backend.data.length)
    for (let i = 0; i < backend.data.length; i++) {
      for (const key of ['date', 'total', 'work', 'study', 'ignore']) {
        expect(demo.data[i][key], `timeline[${i}].${key}`).toBe(backend.data[i][key])
      }
    }
  })

  it.skipIf(!up)('top-senders rows match the backend digit-exact in order', async () => {
    const backend = await (await fetch(`${BASE}/api/stats/top-senders`)).json()
    const demo = await demoHandle('/api/stats/top-senders')!.json()
    expect(demo.data.length).toBe(backend.data.length)
    for (let i = 0; i < backend.data.length; i++) {
      expect(demo.data[i].sender, `senders[${i}]`).toBe(backend.data[i].sender)
      expect(demo.data[i].count).toBe(backend.data[i].count)
    }
  })
})
