import { describe, expect, it } from "vitest";
import { nearestStrike } from "@/lib/options";

describe("nearestStrike", () => {
  const strikes = [100, 320, 330, 340, 500];

  it("picks the strike closest to the target", () => {
    expect(nearestStrike(strikes, 334)).toBe(330);
    expect(nearestStrike(strikes, 336)).toBe(340);
    expect(nearestStrike(strikes, 9999)).toBe(500);
  });

  it("takes the lower strike on a tie, whatever the order", () => {
    expect(nearestStrike([340, 330], 335)).toBe(330);
    expect(nearestStrike([330, 340], 335)).toBe(330);
  });

  it("uses the middle of the chain when there is no usable target", () => {
    for (const target of [null, 0, -1, NaN]) expect(nearestStrike(strikes, target)).toBe(330);
  });

  it("returns null for an empty chain", () => {
    expect(nearestStrike([], 100)).toBeNull();
  });
});
