const monthFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getMonthFormatter(locale: string): Intl.DateTimeFormat {
  let formatter = monthFormatterCache.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    monthFormatterCache.set(locale, formatter);
  }
  return formatter;
}

// The same units formatCurrency shortens to, largest first.
const TICK_UNITS: Record<string, [number, string][]> = {
  "en-US": [
    [1_000_000_000, "B"],
    [1_000_000, "M"],
    [1_000, "K"],
  ],
  "zh-TW": [
    [100_000_000, "億"],
    [10_000, "萬"],
  ],
  "zh-CN": [
    [100_000_000, "亿"],
    [10_000, "万"],
  ],
};

/**
 * Compact axis label (500, 50K, 2.5M; 250萬 in Chinese), up to three digits. Pass
 * the axis `step` when ticks are closer together than that; otherwise neighbours
 * like 1.995M and 2.000M both print as "2M". When a unit would need more than two
 * decimals for that step, the next smaller unit is used instead
 * (formatChartTick(1_000_500, "en-US", 500) -> "1000.5K"), keeping labels distinct.
 * Plain numbers allow up to four decimals. With niceTicks' 1% minimum span, labels
 * stay within ~6 characters; a negative axis near 10M can reach 7 ("-10.05M").
 */
export function formatChartTick(v: number, locale: string, step?: number): string {
  const abs = Math.abs(v);
  const units: [number, string][] = [...(TICK_UNITS[locale] ?? TICK_UNITS["en-US"]), [1, ""]];
  for (const [i, [unit, suffix]] of units.entries()) {
    // Without a step, 999,999 rounds to 1000K, which is 1M.
    const smaller = units[i + 1]?.[0] ?? 1;
    const reached = step ? abs : Math.round(abs / smaller) * smaller;
    if (unit > 1 && reached < unit) continue;
    if (!step || step <= 0) {
      const scaled = v / unit;
      return `${Math.abs(scaled) >= 100 ? Math.round(scaled) : Number(scaled.toPrecision(3))}${suffix}`;
    }
    const decimals = Math.max(0, Math.ceil(-Math.log10(step / unit) - 1e-9));
    if (decimals > 2 && unit > 1) continue;
    return `${(v / unit).toFixed(Math.min(decimals, unit === 1 ? 4 : 2))}${suffix}`;
  }
  return String(Math.round(v));
}

/**
 * Evenly spaced ticks on a 1/2/5 x 10^n step that cover [min, max]. Use with a
 * custom domain so the axis lands on round values instead of splitting an
 * arbitrary padded range into fractions.
 */
export function niceTicks(min: number, max: number, count = 5): { ticks: number[]; step: number } {
  // Never zoom below 1% of the axis magnitude: a near-flat series reads as flat
  // instead of turning noise into a full-height swing with unreadable labels.
  const minSpan = Math.max(Math.abs(min), Math.abs(max)) * 0.01;
  if (max - min < minSpan) {
    const mid = (min + max) / 2;
    min = mid - minSpan / 2;
    max = mid + minSpan / 2;
  }
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return { ticks: [min], step: 0 };
  const raw = span / Math.max(1, count - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let i = 0; lo + i * step <= hi + step / 2; i++) {
    ticks.push(Number((lo + i * step).toPrecision(12)));
  }
  return { ticks, step };
}

export function getMonthTickInterval(pointCount: number, targetTicks = 6): number {
  if (pointCount <= targetTicks) return 0;
  return Math.max(0, Math.ceil(pointCount / targetTicks) - 1);
}

/**
 * Format a "YYYY-MM" key into a short localized month label (e.g. "Apr 2026").
 * Cached per locale in a module-level Map.
 */
export function formatMonthLabel(monthKey: string, locale = "en-US"): string {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number(yearStr);
  const monthIndex = Number(monthStr) - 1;
  if (Number.isNaN(year) || Number.isNaN(monthIndex)) return monthKey;
  try {
    const d = new Date(Date.UTC(year, monthIndex, 1));
    return getMonthFormatter(locale).format(d);
  } catch {
    return monthKey;
  }
}

/**
 * Map an array of points containing `monthKey` to include formatted `label`.
 */
export function attachMonthLabels<T extends { monthKey: string }>(
  points: readonly T[],
  locale: string,
): Array<T & { label: string }> {
  return points.map((p) => ({
    ...p,
    label: formatMonthLabel(p.monthKey, locale),
  }));
}

// Decimals that keep percent ticks distinct: 1 by default, more for sub-0.1 steps.
export function pctDecimals(step?: number): number {
  return step && step < 0.1 ? Math.min(4, -Math.floor(Math.log10(step))) : 1;
}

// Signed percent; a value that rounds to zero reads "0.0%", never "+0.0%" or "-0.0%".
export function signedPct(v: number, decimals: number): string {
  const r = Number(v.toFixed(decimals)) || 0;
  return `${r > 0 ? "+" : ""}${r.toFixed(decimals)}%`;
}
