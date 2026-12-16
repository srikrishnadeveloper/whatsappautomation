import { describe, it, expect } from 'vitest'
import { formatContact, contactInitial } from '../formatContact'

describe('formatContact', () => {
  it('prefers a real sender name', () => {
    expect(formatContact('Priya Sharma', '919876543210@s.whatsapp.net')).toBe('Priya Sharma')
  })

  it('formats digit-only JIDs as +phone', () => {
    expect(formatContact(null, '919876543210@s.whatsapp.net')).toBe('+919876543210')
  })

  it('strips group JID suffixes', () => {
    expect(formatContact(null, '120363012345@g.us')).toBe('+120363012345')
  })

  it('falls back to Unknown when nothing is usable', () => {
    expect(formatContact(null, null)).toBe('Unknown')
    expect(formatContact('', '')).toBe('Unknown')
    expect(formatContact(undefined, undefined)).toBe('Unknown')
  })

  it('ignores the literal "Unknown" sender and uses the JID instead', () => {
    expect(formatContact('Unknown', '919876543210@s.whatsapp.net')).toBe('+919876543210')
  })

  it('ignores senders containing @ (they are JIDs, not names)', () => {
    expect(formatContact('user@s.whatsapp.net', null)).toBe('+user'.replace('+user', 'user'))
  })

  it('keeps non-digit cleaned content as-is', () => {
    expect(formatContact(null, 'Family Group')).toBe('Family Group')
  })

  it('trims whitespace from real names', () => {
    expect(formatContact('  Kumar  ', null)).toBe('Kumar')
  })

  it('single-character senders are not treated as names', () => {
    expect(formatContact('K', '919876543210@s.whatsapp.net')).toBe('+919876543210')
  })
})

describe('contactInitial', () => {
  it('returns the uppercase first letter', () => {
    expect(contactInitial('priya', null)).toBe('P')
  })

  it('returns + for phone-only contacts', () => {
    expect(contactInitial(null, '919876543210@s.whatsapp.net')).toBe('+')
  })

  it('returns U for unknown contacts', () => {
    expect(contactInitial(null, null)).toBe('U')
  })
})
