import { describe, expect, it } from "vitest";
import { niceTicks, pctDecimals, signedPct } from "@/lib/chart-formatters";

describe("percent ticks", () => {
  it("signs only non-zero values after rounding", () => {
    expect(signedPct(0, 1)).toBe("0.0%");
    expect(signedPct(-0.04, 1)).toBe("0.0%");
    expect(signedPct(15, 1)).toBe("+15.0%");
    expect(signedPct(-2.5, 2)).toBe("-2.50%");
  });

  it("keeps small-range ticks distinct", () => {
    for (const [min, max] of [
      [0, 0.23],
      [-0.05, 0.05],
      [0, 0.6],
      [0, 130],
    ]) {
      const { ticks, step } = niceTicks(min, max);
      const labels = ticks.map((v) => signedPct(v, pctDecimals(step)));
      expect(new Set(labels).size).toBe(labels.length);
    }
  });
});
