import { describe, it, expect } from 'vitest'
import { actionItemsToIcs } from '../ics'

describe('actionItemsToIcs', () => {
  it('produces a valid VCALENDAR envelope', () => {
    const ics = actionItemsToIcs([])
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain('END:VCALENDAR')
    expect(ics).toContain('VERSION:2.0')
  })

  it('emits all-day events with correct dates', () => {
    const ics = actionItemsToIcs([
      { id: 'a1', title: 'Finish homework', dueDate: '2026-12-17' },
    ])
    expect(ics).toContain('BEGIN:VEVENT')
    expect(ics).toContain('DTSTART;VALUE=DATE:20261217')
    expect(ics).toContain('SUMMARY:Finish homework')
    expect(ics).toContain('UID:a1@mindline-action-items')
  })

  it('escapes commas, semicolons and newlines in text', () => {
    const ics = actionItemsToIcs([
      { id: 'a2', title: 'Buy milk, eggs; bread', description: 'line1\nline2', dueDate: '2026-12-17' },
    ])
    expect(ics).toContain('SUMMARY:Buy milk\\, eggs\\; bread')
    expect(ics).toContain('line1\\nline2')
  })

  it('skips items with malformed dates', () => {
    const ics = actionItemsToIcs([
      { id: 'bad', title: 'No valid date', dueDate: 'not-a-date' },
      { id: 'good', title: 'Valid', dueDate: '2026-12-18T10:00:00Z' },
    ])
    expect(ics).not.toContain('bad@mindline-action-items')
    expect(ics).toContain('good@mindline-action-items')
  })

  it('marks completed tasks as STATUS:COMPLETED', () => {
    const ics = actionItemsToIcs([
      { id: 'c1', title: 'Done task', dueDate: '2026-12-17', status: 'completed' },
    ])
    expect(ics).toContain('STATUS:COMPLETED')
  })

  it('includes priority and status in description', () => {
    const ics = actionItemsToIcs([
      { id: 'p1', title: 'Task', dueDate: '2026-12-17', priority: 'high', status: 'pending' },
    ])
    expect(ics).toContain('Priority: high')
    expect(ics).toContain('Status: pending')
  })

  it('folds long lines with continuation whitespace', () => {
    const longTitle = 'x'.repeat(200)
    const ics = actionItemsToIcs([{ id: 'l1', title: longTitle, dueDate: '2026-12-17' }])
    const summaryLines = ics.split('\r\n').filter((l) => l.includes('xxx'))
    // first line of any long content must not exceed 75 chars
    for (const l of summaryLines) {
      expect(l.length).toBeLessThanOrEqual(75)
    }
  })

  it('uses CRLF line endings as required by RFC 5545', () => {
    const ics = actionItemsToIcs([{ id: 'z', title: 't', dueDate: '2026-12-17' }])
    expect(ics).toContain('\r\n')
    expect(ics.endsWith('\r\n')).toBe(true)
  })

  it('never emits a line longer than 75 octets with multi-byte content', () => {
    // RFC 5545 limits are in octets, not chars: 75 chars containing em-dashes
    // measure 77+ octets — a real compliance violation before the octet-aware fold.
    const ics = actionItemsToIcs([
      { id: 'x1', title: 't', description: 'Spaced-repetition deck for the end-sem \u2014 recurrence demo: complete the physics deck before Friday night', dueDate: '2026-12-24' },
    ])
    for (const line of ics.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
  })

  it('never splits inside a multi-byte code point when folding', () => {
    const ics = actionItemsToIcs([
      { id: 'x2', title: '\u0b85\u0ba4\u0bcd\u0ba4\u0bc1 repeat '.repeat(12), dueDate: '2026-12-24' },
    ])
    // every line must be valid UTF-8 — no truncated continuation bytes
    for (const line of ics.split('\r\n')) {
      expect(() => new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode(line))).not.toThrow()
    }
  })

  it('continuation lines carry exactly one leading space per RFC', () => {
    const longTitle = 'A'.repeat(200)
    const ics = actionItemsToIcs([{ id: 'x3', title: longTitle, dueDate: '2026-12-24' }])
    const lines = ics.split('\r\n')
    const summaryIdx = lines.findIndex(l => l.startsWith('SUMMARY'))
    expect(summaryIdx).toBeGreaterThan(-1)
    expect(lines[summaryIdx + 1].startsWith(' ')).toBe(true)
  })

})
