import { describe, expect, it } from "vitest";

import { snapshotCronInstant } from "@/lib/app-day";

describe("snapshotCronInstant", () => {
  const day = "2026-07-02T00:00:00.000Z"; // Taiwan business day 2026-07-02
  const cronStart = Date.parse("2026-07-01T21:30:00.000Z"); // 05:30 Taipei

  it("sits after the cron run that writes the snapshot, so rows it posts stay in the baseline", () => {
    // The cron finishes within its 50s budget; recurring rows it materializes carry
    // materializedAt after 21:30:00 and must not pass the contribution floor (#509).
    expect(snapshotCronInstant(day).getTime()).toBeGreaterThan(cronStart + 60_000);
  });

  it("sits before the business day's UTC midnight, so deposits dated that day still count", () => {
    expect(snapshotCronInstant(day).getTime()).toBeLessThan(Date.parse(day));
  });
});
