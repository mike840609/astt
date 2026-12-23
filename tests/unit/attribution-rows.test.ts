import { describe, expect, it } from "vitest";
import { attributionRows } from "@/components/analysis/attribution-rows";

const item = (i: number, cash: number, market: number) => ({
  accountId: `a${i}`,
  accountName: `Account ${i}`,
  category: "BANK",
  startValue: 100,
  endValue: 100 + cash + market,
  totalDelta: cash + market,
  cashContribution: cash,
  marketPerformance: market,
});

describe("attributionRows", () => {
  it("combines everything after the ten largest into one row that keeps the total", () => {
    const items = Array.from({ length: 12 }, (_, i) =>
      item(i, 60_000, i === 11 ? -30_000 : -5_000),
    );
    const rows = attributionRows(items, (count) => `${count} more`);

    expect(rows).toHaveLength(11);
    expect(rows.slice(0, 10)).toEqual(items.slice(0, 10));
    expect(rows[10]).toMatchObject({
      accountName: "2 more",
      category: null,
      startValue: 200,
      endValue: 85_200,
      totalDelta: 85_000,
      cashContribution: 120_000,
      marketPerformance: -35_000,
    });
    const sum = (list: { totalDelta: number }[]) => list.reduce((s, r) => s + r.totalDelta, 0);
    expect(sum(rows)).toBe(sum(items));
  });

  it("shows up to ten accounts as they are", () => {
    const items = Array.from({ length: 10 }, (_, i) => item(i, 10, 0));
    expect(attributionRows(items, String)).toEqual(items);
    expect(attributionRows([], String)).toEqual([]);
  });
});
