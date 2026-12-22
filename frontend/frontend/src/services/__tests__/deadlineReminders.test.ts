import { describe, it, expect, vi, afterEach } from 'vitest'
import { dueState } from '../deadlineReminders'
import { localDateString } from '../../utils/dates'

function isoDaysFromToday(n: number): string {
  const today = localDateString()
  const [y, m, d] = today.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}


const apiMocks = vi.hoisted(() => ({
  authFetch: vi.fn(),
}))

vi.mock('../api', () => ({
  API_BASE: '/api',
  authFetch: apiMocks.authFetch,
}))

function jsonActionItems(items: unknown[] = []) {
  return {
    ok: true,
    json: async () => ({ success: true, data: items }),
  }
}

function installFakeDocument() {
  const listeners = new Map<string, EventListener>()
  const fakeDocument = {
    hidden: false,
    addEventListener: vi.fn((name: string, listener: EventListener) => {
      listeners.set(name, listener)
    }),
    removeEventListener: vi.fn((name: string, listener: EventListener) => {
      if (listeners.get(name) === listener) listeners.delete(name)
    }),
    dispatchVisibility() {
      listeners.get('visibilitychange')?.(new Event('visibilitychange'))
    },
  }
  vi.stubGlobal('document', fakeDocument)
  return fakeDocument
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('deadline reminder scheduler ownership and visibility', () => {
  it('is reference-counted and stops future polls after the last owner releases', async () => {
    vi.useFakeTimers()
    const fakeDocument = installFakeDocument()
    apiMocks.authFetch.mockResolvedValue(jsonActionItems())
    vi.resetModules()
    const mod = await import('../deadlineReminders')

    const stopOne = mod.startDeadlineReminders()
    const stopTwo = mod.startDeadlineReminders()
    expect(fakeDocument.addEventListener).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(20_000)
    expect(apiMocks.authFetch).toHaveBeenCalledTimes(1)

    stopOne()
    expect(fakeDocument.removeEventListener).not.toHaveBeenCalled()
    stopTwo()
    expect(fakeDocument.removeEventListener).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(20 * 60 * 1000)
    expect(apiMocks.authFetch).toHaveBeenCalledTimes(1)

    // A later authenticated owner gets its own initial check; freshness is not
    // inherited across logout/account teardown.
    const restart = mod.startDeadlineReminders()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(apiMocks.authFetch).toHaveBeenCalledTimes(2)
    restart()
  })

  it('does not poll hidden and reconciles exactly once when visible again', async () => {
    vi.useFakeTimers()
    const fakeDocument = installFakeDocument()
    apiMocks.authFetch.mockResolvedValue(jsonActionItems())
    vi.resetModules()
    const mod = await import('../deadlineReminders')
    const stop = mod.startDeadlineReminders()

    fakeDocument.hidden = true
    fakeDocument.dispatchVisibility()
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000)
    expect(apiMocks.authFetch).not.toHaveBeenCalled()

    fakeDocument.hidden = false
    fakeDocument.dispatchVisibility()
    fakeDocument.dispatchVisibility()
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMocks.authFetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(apiMocks.authFetch).toHaveBeenCalledTimes(1)

    // Rapid hidden/visible cycling cannot accelerate the 15-minute product
    // refresh into a visibility-triggered polling loop.
    fakeDocument.hidden = true
    fakeDocument.dispatchVisibility()
    fakeDocument.hidden = false
    fakeDocument.dispatchVisibility()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(apiMocks.authFetch).toHaveBeenCalledTimes(1)
    stop()
  })
})

const base = { id: 'x', title: 't', status: 'pending', dueDate: null }

describe('dueState classification contract', () => {
  it('completed and cancelled items never remind', () => {
    const yesterday = isoDaysFromToday(-1)
    expect(dueState({ ...base, status: 'completed', dueDate: yesterday })).toBeNull()
    expect(dueState({ ...base, status: 'cancelled', dueDate: yesterday })).toBeNull()
  })

  it('no dueDate never reminds', () => {
    expect(dueState(base)).toBeNull()
  })

  it('overdue is exactly the local calendar before today', () => {
    expect(dueState({ ...base, dueDate: isoDaysFromToday(-1) })).toBe('overdue')
    expect(dueState({ ...base, dueDate: isoDaysFromToday(-30) })).toBe('overdue')
  })

  it('due-today is exactly the local today', () => {
    expect(dueState({ ...base, dueDate: isoDaysFromToday(0) })).toBe('due-today')
  })

  it('tomorrow does not remind yet', () => {
    expect(dueState({ ...base, dueDate: isoDaysFromToday(1) })).toBeNull()
  })

  it('full-ISO residue classifies identically to date-only', () => {
    const yesterday = isoDaysFromToday(-1)
    expect(dueState({ ...base, dueDate: yesterday + 'T00:00:00.000Z' })).toBe('overdue')
    expect(dueState({ ...base, dueDate: isoDaysFromToday(0) + 'T18:30:00.000Z' })).toBe('due-today')
  })
})
