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
 * Chart points: percent change from the first point when `percent` (from the
 * cent-rounded change, as the badge and periodChanges compute it), and the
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
    const netWorthPct = pct ? (toCents(point.netWorth - base) / Math.abs(base)) * 100 : undefined;
    const value = percent ? netWorthPct : point.netWorth;
    return {
      ...point,
      ...(netWorthPct !== undefined ? { netWorthPct } : {}),
      ...(hasLive && i >= series.length - 2 && value !== undefined ? { liveSegment: value } : {}),
    };
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * First business day inside `range`, ending on `today`. `days - 1` makes the
 * window exactly `days` calendar days wide. With `calendarYear` (dashboard),
 * 1Y instead opens the day after the same date last year (Feb 29 -> Feb 28),
 * matching periodChanges' trailing year across leap years.
 */
export function rangeCutoff(range: TrendRange, today: Date, calendarYear: boolean): Date {
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  if (range.ytd) return new Date(Date.UTC(year, 0, 1));
  if (calendarYear && range.days === 365) {
    const lastYearDay = Math.min(
      today.getUTCDate(),
      new Date(Date.UTC(year - 1, month + 1, 0)).getUTCDate(),
    );
    return new Date(Date.UTC(year - 1, month, lastYearDay + 1));
  }
  return new Date(today.getTime() - (range.days - 1) * DAY_MS);
}

/**
 * Round half away from zero to cents, like periodChanges' Decimal
 * toDecimalPlaces(2). toFixed(4) first drops subtraction noise
 * (100.005 - 100 = 0.00499999...), and `+ 0` turns -0 into 0.
 * ponytail: float, not Decimal; exact while balances stay well under 1e11.
 */
export function toCents(value: number): number {
  return (Math.sign(value) * Math.round(Number((Math.abs(value) * 100).toFixed(4)))) / 100 + 0;
}

/**
 * Change shown on the range badge. The end is the live balance when given,
 * whether or not the dashed segment is drawn. With `today` (dashboard), an
 * opening snapshot from today or later is no prior balance, as in periodChanges.
 */
export function trendPeriodChange(
  series: readonly { date: string; netWorth: number }[],
  liveNetWorth?: number,
  today?: string,
): { delta: number; pct: number | null } | null {
  const opening = series[0];
  if (!opening) return null;
  if (today !== undefined && opening.date >= today) return null;
  if (liveNetWorth === undefined && series.length < 2) return null;
  const delta = toCents((liveNetWorth ?? series[series.length - 1].netWorth) - opening.netWorth);
  return { delta, pct: opening.netWorth === 0 ? null : (delta / Math.abs(opening.netWorth)) * 100 };
}
