// The API sends calendar days as UTC-midnight ISO timestamps
// ("2026-12-16T00:00:00.000Z"). `new Date()` on those yields the UTC
// instant, which renders as the previous calendar day in negative-offset
// timezones. Take the calendar part and rebuild it as a local date so
// labels match the user's calendar.
export function parseLocalDate(iso: string): Date {
  const datePart = iso.slice(0, 10)
  const [y, m, d] = datePart.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

// YYYY-MM-DD for the LOCAL calendar day of `d` (default: now). Never use
// `new Date().toISOString().split('T')[0]` for user-facing "today" logic:
// toISOString is UTC, so before ~05:30 IST (and similar windows in every
// non-zero timezone) the string is yesterday's date, mislabeling due dates,
// overdue states, and calendar highlights.
export function localDateString(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
