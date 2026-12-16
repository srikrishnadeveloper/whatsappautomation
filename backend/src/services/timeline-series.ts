export interface DayCounts { total: number; work: number; study: number; ignore: number }
export type TimelineMap = Record<string, DayCounts>;

const ZERO: DayCounts = { total: 0, work: 0, study: 0, ignore: 0 };

// Build a continuous day series across the requested range. Days without
// messages must be present as zero bars: omitting them visually compresses
// the axis and makes sparse activity look consecutive. Keys use UTC dates,
// matching the grouping in the stats route.
export function buildContinuousSeries(
  timeline: TimelineMap,
  days: number,
  now: Date = new Date()
): Array<{ date: string } & DayCounts> {
  const span = Math.max(1, Math.min(90, Number(days) || 7));
  const series: Array<{ date: string } & DayCounts> = [];
  const todayUtc = now.toISOString().split('T')[0];
  const end = new Date(`${todayUtc}T00:00:00.000Z`).getTime();
  for (let i = span - 1; i >= 0; i--) {
    const key = new Date(end - i * 86400000).toISOString().split('T')[0];
    series.push({ date: key, ...(timeline[key] || { ...ZERO }) });
  }
  return series;
}
