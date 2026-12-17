export interface DayCounts { total: number; work: number; study: number; ignore: number }
export type TimelineMap = Record<string, DayCounts>;

const ZERO: DayCounts = { total: 0, work: 0, study: 0, ignore: 0 };

// Build a continuous day series across the requested range. Days without
// messages must be present as zero bars: omitting them visually compresses
// the axis and makes sparse activity look consecutive. Keys are owner-local
// calendar dates, matching the grouping in the stats route — UTC keys put an
// IST user's first 5.5 morning hours into the previous day's bar.
import { localTodayString } from './local-date';

export function buildContinuousSeries(
  timeline: TimelineMap,
  days: number,
  now: Date = new Date()
): Array<{ date: string } & DayCounts> {
  const span = Math.max(1, Math.min(90, Number(days) || 7));
  const series: Array<{ date: string } & DayCounts> = [];
  const todayLocal = localTodayString(now);
  const end = new Date(`${todayLocal}T00:00:00.000Z`).getTime();
  for (let i = span - 1; i >= 0; i--) {
    const key = new Date(end - i * 86400000).toISOString().split('T')[0];
    series.push({ date: key, ...(timeline[key] || { ...ZERO }) });
  }
  return series;
}
