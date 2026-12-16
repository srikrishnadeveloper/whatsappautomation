/**
 * Recurring action items.
 *
 * Completing a recurring item spawns the next instance with the due date
 * advanced by one interval. Kept deliberately small: daily and weekly cover
 * the overwhelming majority of personal recurring tasks, and a simple
 * fixed-interval model cannot surprise anyone the way cron-like rules do.
 */

export type Recurrence = 'daily' | 'weekly';

export function normalizeRecurrence(value: unknown): Recurrence | null {
  return value === 'daily' || value === 'weekly' ? value : null;
}

const INTERVAL_DAYS: Record<Recurrence, number> = { daily: 1, weekly: 7 };

/**
 * The next instance's due date (YYYY-MM-DD), advanced from the current due
 * date when one exists — otherwise from today. Advanced in calendar days
 * using UTC-safe date-only arithmetic so neither server nor user timezone
 * can shift the result across a day boundary.
 */
export function nextRecurrenceDueDate(dueDate: string | null | undefined, recurrence: Recurrence, now: Date = new Date()): string {
  const base = dueDate && /^\d{4}-\d{2}-\d{2}/.test(dueDate)
    ? dueDate.slice(0, 10)
    : now.toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const [y, m, d] = base.split('-').map(Number);
  // Roll forward in whole intervals until the next occurrence is in the
  // future — completing a week-late daily task must not spawn an instance
  // that is already overdue.
  const intervalMs = INTERVAL_DAYS[recurrence] * 86400000;
  let ms = Date.UTC(y, m - 1, d) + intervalMs;
  const [ty, tm, td] = today.split('-').map(Number);
  const startOfTodayMs = Date.UTC(ty, tm - 1, td);
  while (ms <= startOfTodayMs) ms += intervalMs;
  return new Date(ms).toISOString().slice(0, 10);
}
