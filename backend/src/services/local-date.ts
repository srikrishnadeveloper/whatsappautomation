// Owner-local calendar date arithmetic. The owner is in a non-UTC timezone:
// before 05:30 IST the UTC date is still yesterday, so naive UTC date math
// makes "today" tasks instantly overdue, "tomorrow" land a day early, and
// stats buckets miscount. Shares one configurable offset (default IST) with
// the digest scheduler.
export function ownerLocalDate(daysFromNow = 0): string {
  const offsetMin = parseInt(process.env.DIGEST_UTC_OFFSET_MINUTES || '330', 10);
  return new Date(Date.now() + (offsetMin + daysFromNow * 24 * 60) * 60 * 1000).toISOString().slice(0, 10);
}

export function localOffsetMinutes(): number {
  const raw = process.env.LOCAL_UTC_OFFSET_MINUTES || process.env.DIGEST_UTC_OFFSET_MINUTES || '330';
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : 330;
}

// Calendar date (YYYY-MM-DD) of an arbitrary instant in the owner's timezone.
// The shift-then-format trick treats the offset-adjusted instant as UTC, which
// is exact for fixed offsets and avoids any dependency on server tzdata.
export function localDateString(input: Date | string | number): string {
  const ms = input instanceof Date ? input.getTime() : typeof input === 'number' ? input : new Date(input).getTime();
  return new Date(ms + localOffsetMinutes() * 60000).toISOString().split('T')[0];
}

export function localTodayString(now: Date = new Date()): string {
  return localDateString(now);
}

// Inclusive start/exclusive end instants (ms since epoch) of an owner-local
// calendar day — the inverse of localDateString. Date.UTC month/day overflow
// arithmetic handles month and year rollovers exactly. Use for any query or
// bucket bounded by owner-local days; server-local midnights are the bug
// family this exists to prevent.
export function localDayRangeUtc(dayStr: string): { startMs: number; endMs: number } {
  const [y, m, d] = dayStr.split('-').map(Number);
  const startMs = Date.UTC(y, m - 1, d) - localOffsetMinutes() * 60000;
  return { startMs, endMs: startMs + 24 * 3600 * 1000 };
}
