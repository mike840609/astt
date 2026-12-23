import { afterEach, describe, expect, it, vi } from "vitest";
import { currentBackfillPlan } from "@/components/accounts/recurring-backfill";
import { backfillPlan, computeDueOccurrences } from "@/lib/recurring-schedule";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const today = day("2026-12-22");
const plan = (startDate: string, endDate = "", frequency: "MONTHLY" | "WEEKLY" = "MONTHLY") =>
  backfillPlan({ startDate, endDate, frequency }, today);

describe("backfillPlan", () => {
  it("counts what the server would post for a start date a year ago", () => {
    expect(plan("2025-12-22")).toEqual({ count: 13, next: "2026-12-22" });
    expect(plan("2025-12-22")?.count).toBe(
      computeDueOccurrences(
        {
          nextRunDate: day("2025-12-22"),
          startDate: day("2025-12-22"),
          endDate: null,
          frequency: "MONTHLY",
        },
        today,
      ).occurrences.length,
    );
    expect(plan("2025-12-23")).toEqual({ count: 12, next: "2026-12-23" });
  });

  it("has nothing to ask when the first period is today or later", () => {
    expect(plan("2026-12-22")).toBeNull();
    expect(plan("2027-01-05")).toBeNull();
  });

  it("keeps the start's day of month for the next period", () => {
    expect(
      backfillPlan(
        { startDate: "2026-01-31", endDate: "", frequency: "MONTHLY" },
        day("2026-02-10"),
      ),
    ).toEqual({ count: 1, next: "2026-02-28" });
    expect(plan("2026-10-31")).toEqual({ count: 2, next: "2026-12-31" });
  });

  it("stops at the end date", () => {
    expect(plan("2026-10-15", "2026-11-30")).toEqual({ count: 2, next: null });
    expect(plan("2026-10-15", "2027-01-15")).toEqual({ count: 3, next: "2027-01-15" });
  });

  it("counts a backlog longer than one run posts", () => {
    expect(plan("2000-01-01", "", "WEEKLY")?.count).toBe(1408);
  });

  it("has no plan for an incomplete or reversed date range", () => {
    expect(plan("")).toBeNull();
    expect(plan("2026-10-15", "2026-10-01")).toBeNull();
  });
});

describe("currentBackfillPlan", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("does not call the user's own today a start in the past", () => {
    vi.stubEnv("TZ", "UTC");
    vi.useFakeTimers();
    // Already 12/23 in Taiwan.
    vi.setSystemTime(new Date("2026-12-22T20:00:00.000Z"));
    const plan = (startDate: string) =>
      currentBackfillPlan({ startDate, endDate: "", frequency: "WEEKLY" });
    expect(plan("2026-12-22")).toBeNull();
    // From the day before, it counts on Taiwan's day like the server: 12/16 and 12/23.
    expect(plan("2026-12-16")).toEqual({ count: 2, next: "2026-12-23" });
  });

  it("ignores the years a date input passes through while 2025 is typed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T04:00:00.000Z"));
    const plan = (startDate: string) =>
      currentBackfillPlan({ startDate, endDate: "", frequency: "WEEKLY" });
    for (const year of ["0002", "0020", "0202", "1969"]) expect(plan(`${year}-01-15`)).toBeNull();
    expect(plan("1970-01-15")?.count).toBe(2971);
    expect(plan("2025-01-15")?.count).toBe(101);
  });
});
