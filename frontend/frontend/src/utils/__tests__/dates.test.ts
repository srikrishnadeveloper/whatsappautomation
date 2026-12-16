import { describe, it, expect } from 'vitest'
import { parseLocalDate } from '../dates'

describe('parseLocalDate', () => {
  it('parses UTC-midnight timestamps as the same local calendar day', () => {
    const d = parseLocalDate('2026-12-16T00:00:00.000Z')
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(11) // December
    expect(d.getDate()).toBe(16) // NOT 15 — the regression this fixes
  })

  it('parses date-only strings identically', () => {
    const d = parseLocalDate('2026-12-16')
    expect(d.getDate()).toBe(16)
    expect(d.getMonth()).toBe(11)
  })

  it('never shifts across the month boundary regardless of timezone', () => {
    // The bug: new Date('2026-12-01T00:00:00Z') renders as Nov 30 in
    // negative-offset zones. parseLocalDate must always yield the 1st.
    const d = parseLocalDate('2026-12-01T00:00:00.000Z')
    expect(d.getMonth()).toBe(11)
    expect(d.getDate()).toBe(1)
  })

  it('produces midnight local time', () => {
    const d = parseLocalDate('2026-06-15T00:00:00.000Z')
    expect(d.getHours()).toBe(0)
    expect(d.getMinutes()).toBe(0)
  })
})

describe('localDateString', () => {
  it('formats the local calendar day, not UTC', async () => {
    const { localDateString } = await import('../dates')
    // 2026-12-17 00:30 in positive-offset zones is still Dec 16 in UTC;
    // the function must reflect the local wall clock of the host.
    const d = new Date(2026, 11, 17, 0, 30) // local midnight-ish Dec 17
    expect(localDateString(d)).toBe('2026-12-17')
  })

  it('zero-pads month and day', async () => {
    const { localDateString } = await import('../dates')
    expect(localDateString(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})
