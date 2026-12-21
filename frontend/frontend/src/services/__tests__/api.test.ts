/**
 * Oracles for the authFetch token layer (services/api.ts).
 *
 * Why pinned: every authenticated request in the app flows through this one
 * function, and its contracts are what stand between a user and either (a)
 * silently failing requests when a token expires, or (b) a stuck session that
 * never signs out. The 401 → auth:expired dispatch is the ONLY signal the app
 * has to cleanly end a dead session. These are entirely behavioral contracts
 * — a refactor of the header-merge logic or the token-resolution order would
 * break them without any type error.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { authFetch, getAccessToken } from '../api'


// Minimal DOM stubs — the repo's test environment is node (no jsdom), and the
// api module reads these globals lazily inside functions, so plain object
// stubs are sufficient and keep the suite dependency-free.
const store = new Map<string, string>()
const listeners = new Map<string, Array<() => void>>()

beforeEach(() => {
  store.clear()
  listeners.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  })
  vi.stubGlobal('window', {
    dispatchEvent: (ev: { type: string }) => {
      for (const fn of listeners.get(ev.type) || []) fn()
      return true
    },
    addEventListener: (type: string, fn: () => void) => {
      listeners.set(type, [...(listeners.get(type) || []), fn])
    },
    removeEventListener: (type: string, fn: () => void) => {
      listeners.set(type, (listeners.get(type) || []).filter((f) => f !== fn))
    },
    location: { hostname: 'localhost' },
  })
})

const KEY = 'whatsapp_task_manager_auth'

function storeSession(value: unknown) {
  localStorage.setItem(KEY, JSON.stringify(value))
}

describe('token extraction contract', () => {
  beforeEach(() => localStorage.clear())

  it('reads access_token at top level (supabase flat format)', () => {
    storeSession({ access_token: 'flat-token' })
    expect(getAccessToken()).toBe('flat-token')
  })

  it('reads nested session.access_token (supabase nested format)', () => {
    storeSession({ session: { access_token: 'nested-token' } })
    expect(getAccessToken()).toBe('nested-token')
  })

  it('corrupt storage never throws — returns null', () => {
    localStorage.setItem(KEY, '{not valid json')
    expect(getAccessToken()).toBeNull()
  })

  it('missing storage returns null', () => {
    expect(getAccessToken()).toBeNull()
  })
})

describe('authFetch behavior contract', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })
  afterEach(() => vi.unstubAllGlobals())

  function mockFetchOnce(status: number) {
    const spy = vi.fn().mockResolvedValue(new Response('{}', { status }))
    vi.stubGlobal('fetch', spy)
    return spy
  }

  it('an explicit caller Authorization header is never overridden', async () => {
    storeSession({ access_token: 'stored-token' })
    const spy = mockFetchOnce(200)
    await authFetch('/api/x', { headers: { Authorization: 'Bearer caller-token' } })
    const sentHeaders = spy.mock.calls[0][1].headers as Headers
    expect(sentHeaders.get('Authorization')).toBe('Bearer caller-token')
  })

  it('401 WITH a token dispatches auth:expired — the clean sign-out signal', async () => {
    storeSession({ access_token: 'dead-token' })
    mockFetchOnce(401)
    const listener = vi.fn()
    window.addEventListener('auth:expired', listener)
    await authFetch('/api/x')
    window.removeEventListener('auth:expired', listener)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('401 WITHOUT a token does not dispatch — public endpoints must not sign users out', async () => {
    mockFetchOnce(401)
    const listener = vi.fn()
    window.addEventListener('auth:expired', listener)
    await authFetch('/api/x')
    window.removeEventListener('auth:expired', listener)
    expect(listener).not.toHaveBeenCalled()
  })

  it('non-401 errors never dispatch auth:expired', async () => {
    storeSession({ access_token: 'token' })
    mockFetchOnce(500)
    const listener = vi.fn()
    window.addEventListener('auth:expired', listener)
    await authFetch('/api/x')
    window.removeEventListener('auth:expired', listener)
    expect(listener).not.toHaveBeenCalled()
  })
})
