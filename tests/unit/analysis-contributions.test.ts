import { describe, expect, it } from "vitest";
import { computeAnalysisRangeSeries } from "@/lib/services/analysis-series-service";
import type {
  AccountMeta,
  AccountMonthlyContribution,
  NormalizedSnapshot,
  RawHistoryData,
} from "@/lib/services/history-service";

// The rule: changes the user enters are money in or out, only the rest is market
// performance. Every scenario starts from the June 30 snapshot and is entered on
// July 10 in Taipei, after that day's 05:30 snapshot and before the next one.
const NOW = new Date("2026-08-20T04:00:00Z");
const ENTERED = "2026-07-10T04:00:00.000Z";

const broker: AccountMeta = { id: "broker", name: "Broker", category: "BROKERAGE", type: "ASSET" };
const bank: AccountMeta = { id: "bank", name: "Bank", category: "BANK", type: "ASSET" };
const home: AccountMeta = { id: "home", name: "Home", category: "PROPERTY", type: "ASSET" };
const card: AccountMeta = { id: "card", name: "Card", category: "CREDIT_CARD", type: "LIABILITY" };

/** The snapshot the cron takes at 05:30 Taipei on `date`. */
const snapshot = (date: string, accountValues: Record<string, number>) => ({
  date,
  accountValues,
  takenAt: new Date(Date.parse(date) - 150 * 60_000).toISOString(),
  hasBreakdown: true,
});

function run(
  accounts: AccountMeta[],
  days: [string, Record<string, number>][],
  flows: AccountMonthlyContribution[] = [],
  extra: Partial<RawHistoryData> = {},
) {
  const raw: RawHistoryData = {
    snapshots: days.map(([date, values]) => snapshot(date, values)),
    accounts,
    unattributedDates: [],
    ...extra,
  };
  const types = new Map([...(raw.deletedAccounts ?? []), ...accounts].map((a) => [a.id, a.type]));
  const totals: NormalizedSnapshot[] = raw.snapshots.map((s) => {
    const netWorth = Object.entries(s.accountValues).reduce(
      (sum, [id, value]) => sum + (types.get(id) === "LIABILITY" ? -value : value),
      0,
    );
    return {
      id: s.date,
      date: s.date,
      createdAt: s.takenAt!,
      netWorth,
      totalAssets: netWorth,
      totalLiabilities: 0,
      baseCurrency: "TWD",
      label: null,
      note: null,
    };
  });
  const series = computeAnalysisRangeSeries(totals, raw, flows, "6M", NOW);
  const month = (key: string) => {
    const b = series.cashFlowBuckets.find((bucket) => bucket.monthKey === key)!;
    return { contributions: b.contributions, market: b.marketPerformance };
  };
  return { series, month, july: month("2026-07") };
}

const cash = (
  accountId: string,
  contributions: number,
  changedAt = ENTERED,
): AccountMonthlyContribution => ({
  accountId,
  monthKey: changedAt.slice(0, 7),
  contributions,
  changedAt,
});
/** A holding row entered without saying which cash paid for it. */
const unpaid = (changedAt = ENTERED) => ({
  unpaidHoldingChanges: [{ accountId: "broker", changedAt }],
});

const M = 1_000_000;

describe("money the user enters is not market performance", () => {
  it("1. a 500k holding added without taking cash is money in", () => {
    const r = run(
      [broker],
      [
        ["2026-06-30", { broker: M }],
        ["2026-07-10", { broker: M }],
        ["2026-07-11", { broker: 1.5 * M }],
      ],
      [],
      unpaid(),
    );
    expect(r.july).toEqual({ contributions: 500_000, market: 0 });
    expect(r.series.investmentReturnPct).toBe(0);
    expect(r.series.attributionItems[0]).toMatchObject({
      cashContribution: 500_000,
      marketPerformance: 0,
    });
  });

  it("2 and 6. a holding paid from cash is no flow; its later 10% rise is market", () => {
    const r = run(
      [broker],
      [
        ["2026-06-30", { broker: M }],
        ["2026-07-11", { broker: M }],
        ["2026-07-20", { broker: 1.05 * M }],
      ],
    );
    expect(r.july.contributions).toBe(0);
    expect(r.july.market).toBeCloseTo(50_000, 6);
    expect(r.series.investmentReturnPct).toBeCloseTo(0.05, 10);
  });

  it.each(["withdrawal", "balance edit"])(
    "3 and 4. a 500k holding plus a 500k %s the same day cancel out",
    () => {
      const r = run(
        [broker],
        [
          ["2026-06-30", { broker: M }],
          ["2026-07-10", { broker: M }],
          ["2026-07-11", { broker: M }],
        ],
        [cash("broker", -500_000, "2026-07-10T05:00:00.000Z")],
        unpaid(),
      );
      expect(r.july).toEqual({ contributions: 0, market: 0 });
    },
  );

  it("7. a bank balance edited from 100k to 200k is money in", () => {
    const r = run(
      [bank],
      [
        ["2026-06-30", { bank: 100_000 }],
        ["2026-07-11", { bank: 200_000 }],
      ],
      [cash("bank", 100_000)],
    );
    expect(r.july).toEqual({ contributions: 100_000, market: 0 });
  });

  it("8. a home revalued by a balance edit stays market performance", () => {
    const r = run(
      [home],
      [
        ["2026-06-30", { home: 10 * M }],
        ["2026-07-11", { home: 11 * M }],
      ],
    );
    expect(r.july).toEqual({ contributions: 0, market: M });
  });

  it("10. archiving takes the last value out, unarchiving brings it back in", () => {
    const r = run(
      [broker, bank],
      [
        ["2026-06-30", { broker: 500_000, bank: 100 }],
        ["2026-07-10", { broker: 500_000, bank: 100 }],
        ["2026-07-11", { bank: 100 }],
        ["2026-08-02", { bank: 100 }],
        ["2026-08-03", { broker: 500_000, bank: 100 }],
      ],
    );
    expect(r.july).toEqual({ contributions: -500_000, market: 0 });
    expect(r.month("2026-08")).toEqual({ contributions: 500_000, market: 0 });
  });

  it("10b. archiving the only account counts too", () => {
    const r = run(
      [broker],
      [
        ["2026-06-30", { broker: 500_000 }],
        ["2026-07-11", {}],
      ],
    );
    expect(r.july).toEqual({ contributions: -500_000, market: 0 });
  });

  it("11. withdrawing everything and archiving the same day counts once", () => {
    const r = run(
      [broker, bank],
      [
        ["2026-06-30", { broker: 500_000, bank: 100 }],
        ["2026-07-10", { broker: 500_000, bank: 100 }],
        ["2026-07-11", { bank: 100 }],
      ],
      [cash("broker", -500_000)],
    );
    expect(r.july).toEqual({ contributions: -500_000, market: 0 });
  });

  it("12. a deleted account never adds market performance, in any month", () => {
    const r = run(
      [bank],
      [
        ["2026-06-30", { gone: 400_000, bank: 100 }],
        ["2026-07-11", { gone: 500_000, bank: 100 }], // its 100k deposit row went with it
        ["2026-08-10", { gone: 500_000, bank: 100 }],
        ["2026-08-11", { bank: 100 }],
      ],
      [],
      { deletedAccounts: [{ id: "gone", type: "ASSET" }] },
    );
    expect(r.july).toEqual({ contributions: 100_000, market: 0 });
    expect(r.month("2026-08")).toEqual({ contributions: -500_000, market: 0 });
  });

  it("12b. a deleted debt counts with its own sign", () => {
    const r = run(
      [bank],
      [
        ["2026-06-30", { gone: 30_000, bank: 100_000 }],
        ["2026-07-11", { bank: 100_000 }],
      ],
      [],
      { deletedAccounts: [{ id: "gone", type: "LIABILITY" }] },
    );
    expect(r.july).toEqual({ contributions: 30_000, market: 0 });
  });

  it("9. a card balance edited from 10k to 30k is money out", () => {
    const r = run(
      [card, bank],
      [
        ["2026-06-30", { bank: 100_000, card: 10_000 }],
        ["2026-07-11", { bank: 100_000, card: 30_000 }],
      ],
      [cash("card", -20_000)],
    );
    expect(r.july).toEqual({ contributions: -20_000, market: 0 });
  });
});

describe("which snapshot gap an entry belongs to", () => {
  it("keeps recorded cash and market movement in every other gap", () => {
    const r = run(
      [broker],
      [
        ["2026-06-30", { broker: M }],
        ["2026-07-05", { broker: 1.13 * M }], // 100k deposit, 30k market
        ["2026-07-10", { broker: 1.13 * M }],
        ["2026-07-11", { broker: 1.63 * M }], // 500k holding without cash
        ["2026-07-20", { broker: 1.61 * M }], // market
      ],
      [cash("broker", 100_000, "2026-07-03T04:00:00.000Z")],
      unpaid(),
    );
    expect(r.july.contributions).toBeCloseTo(600_000, 6);
    expect(r.july.market).toBeCloseTo(10_000, 6);
  });

  it("matches by the instant the balance changed, buckets by the recorded month", () => {
    // Entered in August for July 31: the August gap has it, July reports it.
    const r = run(
      [bank],
      [
        ["2026-06-30", { bank: 100 }],
        ["2026-07-31", { bank: 100 }],
        ["2026-08-05", { bank: 150 }],
      ],
      [{ ...cash("bank", 50, "2026-08-04T04:00:00.000Z"), monthKey: "2026-07" }],
    );
    expect(r.july.contributions).toBe(50);
  });

  it("waits with an entry until a snapshot contains it", () => {
    const r = run(
      [bank],
      [
        ["2026-06-30", { bank: 100 }],
        ["2026-07-10", { bank: 100 }],
      ],
      [cash("bank", 50)],
    );
    expect(r.july).toEqual({ contributions: 0, market: 0 });
  });

  it("ignores cash booked while the account was archived", () => {
    const r = run(
      [broker, bank],
      [
        ["2026-06-30", { broker: 500, bank: 100 }],
        ["2026-07-05", { bank: 100 }],
        ["2026-07-11", { bank: 100 }],
        ["2026-07-15", { broker: 700, bank: 100 }],
      ],
      [cash("broker", 200)],
    );
    expect(r.july).toEqual({ contributions: 200, market: 0 });
  });

  it("counts a new user's first accounts as money in, not as a gain", () => {
    const r = run(
      [bank],
      [
        ["2026-07-01", {}],
        ["2026-07-11", { bank: 100_000 }],
      ],
      [cash("bank", 100_000)], // the opening balance row
    );
    expect(r.july).toEqual({ contributions: 100_000, market: 0 });
  });
});
