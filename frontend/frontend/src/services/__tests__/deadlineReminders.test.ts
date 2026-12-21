import { describe, it, expect } from 'vitest'
import { dueState } from '../deadlineReminders'
import { localDateString } from '../../utils/dates'

function isoDaysFromToday(n: number): string {
  const today = localDateString()
  const [y, m, d] = today.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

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
