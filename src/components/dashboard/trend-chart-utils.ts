type TrendRange = { label: string; days: number; ytd?: true };

/** Selectable windows for the net-worth trend chart, narrowest first. */
export const TREND_RANGES: TrendRange[] = [
  { label: "1M", days: 30 },
  { label: "3M", days: 90 },
  { label: "6M", days: 180 },
  { label: "YTD", days: 0, ytd: true },
  { label: "1Y", days: 365 },
  { label: "All", days: Infinity },
];

/**
 * Opening window. The chart is handed the full snapshot series (dashboard and
 * History tab alike), so this is purely about what reads well first: recent
 * movement, with the wider windows one tap away.
 */
export const DEFAULT_TREND_RANGE = "3M";

/** Allow-list for the persisted range (see usePersistedRange). */
export const TREND_RANGE_LABELS: readonly string[] = TREND_RANGES.map((r) => r.label);

/**
 * Find the chart point matching an externally-driven active date (e.g. a
 * hovered heatmap cell). Returns undefined when there is no active date or no
 * point on that day — a blank heatmap cell, or a day outside the chart's
 * current range has no point, so the linked marker draws nothing.
 */
export function findChartPoint<T extends { date: string }>(
  data: readonly T[],
  activeDate: string | null,
): T | undefined {
  if (!activeDate) return undefined;
  return data.find((point) => point.date === activeDate);
}

/**
 * Snapshots inside a range starting at `cutoff`. With `withOpening`, also keep
 * the last snapshot before it, the same "last close on or before" baseline
 * periodChanges uses, so the dashboard's 3M and its 90-day change agree.
 */
export function trendWindow<T extends { date: string }>(
  snapshots: readonly T[],
  cutoff: Date,
  withOpening: boolean,
): T[] {
  const index = snapshots.findIndex((s) => new Date(s.date) >= cutoff);
  const from = index === -1 ? snapshots.length : index;
  return snapshots.slice(withOpening ? Math.max(0, from - 1) : from);
}

/**
 * Chart points: percent change from the first point when `percent`, and the
 * dashed last-snapshot -> live segment when `hasLive`. A zero opening balance
 * has no percent change, so no point gets one (callers show a notice instead).
 */
export function trendChartData<T extends { netWorth: number }>(
  series: readonly T[],
  percent: boolean,
  hasLive: boolean,
): (T & { netWorthPct?: number; liveSegment?: number })[] {
  const base = series[0]?.netWorth;
  const pct = percent && base !== undefined && base !== 0;
  return series.map((point, i) => {
    const netWorthPct = pct ? ((point.netWorth - base) / Math.abs(base)) * 100 : undefined;
    const value = percent ? netWorthPct : point.netWorth;
    return {
      ...point,
      ...(netWorthPct !== undefined ? { netWorthPct } : {}),
      ...(hasLive && i >= series.length - 2 && value !== undefined ? { liveSegment: value } : {}),
    };
  });
}
