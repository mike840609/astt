export const MAX_YEARS = 60;

interface ProjectionPoint {
  year: number;
  nominal: number;
  real: number;
}

interface ProjectionResult {
  fireNumber: number;
  fireYear: number | null;
  yearsToFire: number | null;
  progressPct: number;
  points: ProjectionPoint[];
}

export function computeProjection(
  currentNetWorth: number,
  annualExpenses: number,
  annualSavings: number,
  returnFraction: number,
  withdrawalFraction: number,
  inflationFraction: number,
  startYear: number,
): ProjectionResult {
  const fireNumber =
    annualExpenses > 0 && withdrawalFraction > 0 ? annualExpenses / withdrawalFraction : 0;

  const points: ProjectionPoint[] = [];
  let nw = currentNetWorth;
  let fireYear: number | null = null;
  let yearsToFire: number | null = null;

  for (let t = 0; t <= MAX_YEARS; t++) {
    const real = nw / Math.pow(1 + inflationFraction, t);
    points.push({ year: startYear + t, nominal: Math.max(0, nw), real: Math.max(0, real) });
    // fireNumber is in today's dollars (today's expenses / withdrawal rate), so
    // compare it with the inflation-adjusted value, not the nominal one (#842).
    if (fireNumber > 0 && real >= fireNumber && fireYear === null) {
      fireYear = startYear + t;
      yearsToFire = t;
    }
    // Savings are entered in today's money like the target they are compared with,
    // so the amount paid in at the end of each year has grown with inflation too.
    nw = nw * (1 + returnFraction) + annualSavings * Math.pow(1 + inflationFraction, t + 1);
  }

  const progressPct = fireNumber > 0 ? Math.min((currentNetWorth / fireNumber) * 100, 100) : 0;

  return { fireNumber, fireYear, yearsToFire, progressPct, points };
}

export interface MilestoneSpec {
  key: string;
  value: number;
  year: number | null;
  yearsAway: number | null;
  reached: boolean;
}

export function buildMilestones(
  points: ProjectionPoint[],
  currentNetWorth: number,
  fireNumber: number,
): MilestoneSpec[] {
  if (points.length === 0) return [];
  const startYear = points[0].year;

  const specs: { key: string; value: number }[] =
    fireNumber > 0
      ? [
          { key: "ms25", value: fireNumber * 0.25 },
          { key: "ms50", value: fireNumber * 0.5 },
          { key: "ms75", value: fireNumber * 0.75 },
          { key: "ms100", value: fireNumber },
        ]
      : currentNetWorth > 0
        ? [
            { key: "msDouble", value: currentNetWorth * 2 },
            { key: "msTriple", value: currentNetWorth * 3 },
            { key: "msQuintuple", value: currentNetWorth * 5 },
          ]
        : [];

  return specs.map((spec) => {
    // Every target is in today's dollars (a share of the FIRE number, or a
    // multiple of today's net worth), so date it on the real series.
    const hit = points.find((p) => p.real >= spec.value);
    const year = hit?.year ?? null;
    const yearsAway = year != null ? year - startYear : null;
    return { ...spec, year, yearsAway, reached: yearsAway === 0 };
  });
}

/** A stored slider value, or null when the slider could not have produced it. */
export function parseRate(
  raw: string | null,
  { min, max, step }: { min: number; max: number; step: number },
): number | null {
  if (!raw?.trim()) return null;
  const value = Number(raw);
  if (!(value >= min && value <= max)) return null;
  const steps = (value - min) / step;
  return Math.abs(steps - Math.round(steps)) < 1e-6 ? value : null;
}
