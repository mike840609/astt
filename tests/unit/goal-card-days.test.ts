import { afterEach, describe, expect, it, vi } from "vitest";
import { daysFromNow } from "@/components/goals/goal-card";

describe("daysFromNow", () => {
  afterEach(() => vi.useRealTimers());

  it("counts calendar days to a UTC-midnight target, not rounded elapsed time", () => {
    process.env.TZ = "UTC";
    vi.useFakeTimers({ now: new Date("2026-12-20T23:00:00Z") });
    expect(daysFromNow("2028-06-05T00:00:00.000Z")).toBe(533);
    expect(daysFromNow("2026-12-20T00:00:00.000Z")).toBe(0);
    expect(daysFromNow("2026-12-19T00:00:00.000Z")).toBe(-1);
  });
});
