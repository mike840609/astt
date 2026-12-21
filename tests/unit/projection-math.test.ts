import { describe, expect, it } from "vitest";

import { buildMilestones, computeProjection } from "@/components/projections/projection-math";

describe("FIRE projection", () => {
  // $100K, no savings, 7% return, 4% withdrawal of $40K/yr expenses, 2.5% inflation.
  const run = () => computeProjection(100_000, 40_000, 0, 0.07, 0.04, 0.025, 2026);

  it("reaches FI only when the inflation-adjusted portfolio covers the FIRE number (#842)", () => {
    const { fireNumber, fireYear, points } = run();
    expect(fireNumber).toBe(1_000_000);
    const hit = points.find((p) => p.year === fireYear)!;
    // The FIRE number is in today's dollars, so it must be compared in today's dollars.
    expect(hit.real).toBeGreaterThanOrEqual(fireNumber);
    const before = points.find((p) => p.year === fireYear! - 1)!;
    expect(before.real).toBeLessThan(fireNumber);
    // Nominal $1M arrives decades earlier; that year must not count as FI.
    const nominalHit = points.find((p) => p.nominal >= fireNumber)!;
    expect(fireYear).toBeGreaterThan(nominalHit.year);
  });

  it("reports FI as unreachable when only the nominal value ever reaches the target", () => {
    // Nominal $1M arrives within 60 years, but in today's dollars it never does.
    const { fireYear, points } = computeProjection(64_000, 40_000, 0, 0.07, 0.04, 0.025, 2026);
    expect(points.some((p) => p.nominal >= 1_000_000)).toBe(true);
    expect(fireYear).toBeNull();
  });

  it("dates milestones in today's dollars too", () => {
    const { fireNumber, points } = run();
    const milestones = buildMilestones(points, 100_000, fireNumber);
    expect(milestones.every((m) => m.year != null)).toBe(true);
    for (const m of milestones) {
      const hit = points.find((p) => p.year === m.year)!;
      expect(hit.real).toBeGreaterThanOrEqual(m.value);
    }
  });
});
