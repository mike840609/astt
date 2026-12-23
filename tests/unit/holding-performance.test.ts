import { describe, expect, it } from "vitest";
import { dayChange, holdingGain } from "@/lib/holding-performance";

describe("holdingGain", () => {
  const base = { price: 120, multiplier: 1, cost: { average: 100, quantity: 10 } };

  it("compares the current price with the average cost", () => {
    expect(holdingGain(base)).toEqual({ amount: 200, ratio: 0.2 });
    expect(holdingGain({ ...base, price: 75 })).toEqual({ amount: -250, ratio: -0.25 });
  });

  it("counts an option contract's multiplier once", () => {
    // 2 contracts bought at 3.00 and now 4.50 a share: 1.5 x 2 x 100.
    expect(holdingGain({ price: 4.5, multiplier: 100, cost: { average: 3, quantity: 2 } })).toEqual(
      { amount: 300, ratio: 0.5 },
    );
  });

  it("has no gain without a price or a cost, instead of 0", () => {
    expect(holdingGain({ ...base, price: null })).toBeNull();
    expect(holdingGain({ ...base, cost: null })).toBeNull();
  });
});

describe("dayChange", () => {
  it("is the change since the previous close", () => {
    expect(dayChange(102, 100)).toBeCloseTo(0.02);
    expect(dayChange(95, 100)).toBeCloseTo(-0.05);
    expect(dayChange(100, 100)).toBe(0);
  });

  it("is unknown without a usable previous close", () => {
    expect(dayChange(102, null)).toBeNull();
    expect(dayChange(null, 100)).toBeNull();
    expect(dayChange(102, 0)).toBeNull();
  });
});
