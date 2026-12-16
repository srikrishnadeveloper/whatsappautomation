// Owner-local calendar date arithmetic. The owner is in a non-UTC timezone:
// before 05:30 IST the UTC date is still yesterday, so naive UTC date math
// makes "today" tasks instantly overdue, "tomorrow" land a day early, and
// stats buckets miscount. Shares one configurable offset (default IST) with
// the digest scheduler.
export function ownerLocalDate(daysFromNow = 0): string {
  const offsetMin = parseInt(process.env.DIGEST_UTC_OFFSET_MINUTES || '330', 10);
  return new Date(Date.now() + (offsetMin + daysFromNow * 24 * 60) * 60 * 1000).toISOString().slice(0, 10);
}
