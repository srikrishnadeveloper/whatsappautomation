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
