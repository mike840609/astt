import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUnstableCache = vi.hoisted(() => vi.fn());
const mockComputeAnalysisRangeSeries = vi.hoisted(() =>
  vi.fn((..._args: unknown[]) => ({
    buckets: [],
    kpis: {},
    cashFlowBuckets: [],
    cumulativeGrowth: [],
    categoryHistory: [],
    attributionItems: [],
    investmentReturnPct: null,
    returnTrend: [],
    rangeStartIso: "2026-01-01",
  })),
);
const mockCache = vi.hoisted(() => new Map<string, unknown>());
const historyReads = vi.hoisted(() => ({
  snapshots: vi.fn(async (): Promise<unknown[]> => []),
  accounts: vi.fn(async (): Promise<unknown[]> => []),
  rates: vi.fn(async () => new Map<string, number>()),
}));

vi.mock("next/cache", () => ({
  unstable_cache: mockUnstableCache,
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock("@/lib/services/analysis-series-service", () => ({
  computeAnalysisRangeSeries: mockComputeAnalysisRangeSeries,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    netWorthSnapshot: { findMany: historyReads.snapshots },
    account: { findMany: historyReads.accounts },
  },
}));
vi.mock("@/lib/services/exchange-rate-service", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/services/exchange-rate-service")>()),
  getAllExchangeRates: historyReads.rates,
}));
// Keep both history projections real. The independent ledger reads have their
// own database calls and should not count against the history read budget.
vi.mock("@/lib/services/history-service", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/services/history-service")>()),
  getUnpaidHoldingChanges: vi.fn(async () => []),
  getAccountCashFlowRows: vi.fn(async () => []),
}));

vi.mock("@/lib/services/investment-cost-basis-service", () => ({
  getInvestmentCostBasisSummary: vi.fn(async () => ({
    marketValue: 0,
    costedMarketValue: 0,
    costBasis: 0,
    unrealizedGain: null,
    unrealizedGainPct: null,
    pricedHoldingCount: 0,
    costedHoldingCount: 0,
  })),
}));

import {
  getCachedAnalysisPayload,
  getCachedAnalysisRangeSeries,
} from "@/lib/services/analysis-payload-service";

beforeEach(() => {
  for (const read of Object.values(historyReads)) read.mockReset();
  mockUnstableCache.mockReset();
  mockCache.clear();
  mockComputeAnalysisRangeSeries.mockClear();
  mockUnstableCache.mockImplementation(
    (fn: () => Promise<unknown>, keyParts: readonly unknown[]) => {
      const key = JSON.stringify(keyParts);
      return async () => {
        if (!mockCache.has(key)) mockCache.set(key, await fn());
        return mockCache.get(key);
      };
    },
  );
});

describe("getCachedAnalysisPayload", () => {
  it("reads one full history per user and currency across the default and requested ranges", async () => {
    await getCachedAnalysisPayload("user-1", "USD");
    await getCachedAnalysisRangeSeries("user-1", "USD", "All");

    expect(historyReads.snapshots).toHaveBeenCalledTimes(1);
    expect(historyReads.snapshots).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      orderBy: [{ date: "asc" }, { baseCurrency: "asc" }],
      select: expect.objectContaining({ breakdown: true, label: true, note: true }),
    });
    expect(historyReads.accounts).toHaveBeenCalledTimes(1);
    expect(historyReads.accounts).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      select: { id: true, name: true, category: true, type: true },
    });
    expect(historyReads.rates).toHaveBeenCalledTimes(1);

    await getCachedAnalysisPayload("user-2", "USD");
    await getCachedAnalysisPayload("user-1", "EUR");
    expect(historyReads.snapshots).toHaveBeenCalledTimes(3);
  });

  it("invalidates both the inputs and derived ranges on shared and user-scoped changes", async () => {
    await getCachedAnalysisRangeSeries("user-1", "USD", "All");
    expect(mockUnstableCache).toHaveBeenCalledTimes(2);
    for (const [, , options] of mockUnstableCache.mock.calls) {
      expect(options.revalidate).toBe(300);
      expect(options.tags).toEqual(
        expect.arrayContaining([
          "net-worth",
          "snapshots",
          "exchange-rates",
          "prices",
          "accounts",
          "history:user-1",
          "accounts:user-1",
        ]),
      );
    }
  });

  it("fits long portfolios in the data cache without losing history or account values", async () => {
    const accounts = Array.from({ length: 16 }, (_, i) => ({
      id: `account-${String(i).padStart(17, "0")}`,
      name: `Account ${i}`,
      category: "BANK",
      type: "ASSET",
    }));
    const balance = (day: number, index: number) =>
      index + 0.125 + Math.round(100 * day * (1 + Math.sin(index + day))) / 100;
    const rows = Array.from({ length: 2600 }, (_, i) => ({
      id: String(i),
      date: new Date(Date.UTC(2019, 0, i + 1)),
      createdAt: new Date(Date.UTC(2019, 0, i + 1, 9)),
      baseCurrency: "USD",
      totalAssets: 122,
      netWorth: 122,
      totalLiabilities: 0,
      breakdown: Object.fromEntries(
        accounts.map(({ id }, index) => [id, { value: balance(i, index), currency: "USD" }]),
      ),
      label: null,
      note: i === 0 ? '第一筆 "現金"' : null,
    }));
    historyReads.accounts.mockResolvedValue(accounts);
    historyReads.snapshots.mockResolvedValue(rows);

    const payload = await getCachedAnalysisPayload("large", "USD");
    const [key, stored] = [...mockCache.entries()][0];
    // The incremental cache wraps the JSON body in a second JSON envelope.
    const envelope = JSON.stringify({ data: { body: JSON.stringify(stored) } });
    expect(Buffer.byteLength(envelope)).toBeLessThan(2 * 1024 * 1024);
    mockCache.set(key, JSON.parse(JSON.parse(envelope).data.body));
    const second = await getCachedAnalysisPayload("large", "USD");
    expect(second.snapshots).toEqual(payload.snapshots);
    expect(second.snapshots[0]).toMatchObject({ netWorth: 122, note: rows[0].note });
    expect(second.snapshots).toHaveLength(rows.length);
    await getCachedAnalysisRangeSeries("large", "USD", "All");
    expect(historyReads.snapshots).toHaveBeenCalledOnce();
    const history = mockComputeAnalysisRangeSeries.mock.calls.at(-1)![1] as {
      snapshots: { accountValues: Record<string, number> }[];
    };
    expect(history.snapshots.at(-1)?.accountValues[accounts[15].id]).toBe(balance(2599, 15));
  });

  it("serves every row without storing an oversized entry when even compressed input exceeds 2 MiB", async () => {
    const rows = Array.from({ length: 1800 }, (_, i) => ({
      id: String(i),
      date: new Date(Date.UTC(2020, 0, i + 1)),
      createdAt: new Date(Date.UTC(2020, 0, i + 1, 9)),
      baseCurrency: "USD",
      netWorth: i,
      totalAssets: i,
      totalLiabilities: 0,
      breakdown: {},
      label: null,
      // Distinct incompressible notes within the 2,000-character limit.
      note: randomBytes(1200).toString("base64"),
    }));
    historyReads.snapshots.mockResolvedValue(rows);
    const first = await getCachedAnalysisPayload("oversized", "USD");
    expect(historyReads.snapshots).toHaveBeenCalledOnce();
    expect(first.snapshots).toHaveLength(rows.length);
    for (const stored of mockCache.values()) {
      const envelope = JSON.stringify({ data: { body: JSON.stringify(stored) } });
      expect(Buffer.byteLength(envelope)).toBeLessThan(2 * 1024 * 1024);
    }
    const again = await getCachedAnalysisPayload("oversized", "USD");
    expect(again.snapshots.at(-1)?.note).toBe(rows.at(-1)?.note);
    expect(again.snapshots).toEqual(first.snapshots);
    await getCachedAnalysisRangeSeries("oversized", "USD", "All");
    // Each bypass reads its own inputs. No other request could hit that range key.
    expect(mockCache.size).toBe(1);
  });

  it("keeps the same daily winner but distinct fallback rules for totals and account values", async () => {
    const account = { id: "bank", name: "Savings", category: "BANK", type: "ASSET" };
    const day = {
      id: "matching",
      date: new Date("2026-02-01"),
      createdAt: new Date("2026-01-31T21:30:00Z"),
      baseCurrency: "USD",
      netWorth: 1,
      totalAssets: 1,
      totalLiabilities: 0,
      label: "Move",
      note: "Closed loan",
      breakdown: {
        bank: { value: "90", currency: "EUR" },
        loan: { value: 40, currency: "USD", type: "LIABILITY" },
      },
    };
    historyReads.accounts.mockResolvedValue([account]);
    historyReads.rates.mockResolvedValue(new Map([["USD_EUR", 0.5]]));
    historyReads.snapshots.mockResolvedValue([
      day,
      {
        ...day,
        id: "later",
        baseCurrency: "EUR",
        createdAt: new Date("2026-02-01"),
        breakdown: {},
      },
      {
        ...day,
        id: "legacy",
        date: new Date("2026-02-02"),
        createdAt: new Date("2026-02-02T01:00:00Z"),
        baseCurrency: "EUR",
        netWorth: 80,
        totalAssets: 90,
        totalLiabilities: 10,
        breakdown: { unknown: { value: 3, currency: "EUR" } },
      },
    ]);

    const payload = await getCachedAnalysisPayload("user-1", "USD");
    expect(payload.snapshots).toMatchObject([
      {
        id: "matching",
        date: "2026-02-01",
        netWorth: 140,
        totalAssets: 180,
        totalLiabilities: 40,
        label: "Move",
        note: "Closed loan",
      },
      { id: "legacy", date: "2026-02-02", netWorth: 160, totalAssets: 180, totalLiabilities: 20 },
    ]);
    expect(mockComputeAnalysisRangeSeries.mock.calls[0]?.[1]).toEqual({
      snapshots: [
        {
          date: "2026-02-01",
          takenAt: "2026-01-31T21:30:00.000Z",
          hasBreakdown: true,
          accountValues: { bank: 180, loan: 40 },
        },
        {
          date: "2026-02-02",
          takenAt: "2026-02-02T01:00:00.000Z",
          hasBreakdown: true,
          accountValues: { unknown: 6 },
        },
      ],
      accounts: [account],
      unattributedDates: ["2026-02-01", "2026-02-02"],
      deletedAccounts: [{ id: "loan", type: "LIABILITY" }],
      unpaidHoldingChanges: [],
    });
  });

  it("is keyed by user and base currency only — locale is not a key part and meta is reduced", async () => {
    const payload = await getCachedAnalysisPayload("user-1", "USD");

    expect(mockUnstableCache).toHaveBeenCalledTimes(1);
    const keyParts = mockUnstableCache.mock.calls[0]?.[1];
    expect(keyParts).toEqual(["analysis-inputs-3", "user-1", "USD"]);

    expect(payload.meta).toEqual({ defaultRange: "YTD" });
    expect(payload.meta).not.toHaveProperty("hasSnapshots");
    expect(payload.meta).not.toHaveProperty("latestSnapshotAt");
    expect(Object.keys(payload.seriesByRange)).toEqual([payload.meta.defaultRange]);
  });

  it("keys a requested range series by cached input fill, user, base currency, and range", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-24T03:00:00.000Z"));

    await getCachedAnalysisRangeSeries("user-1", "USD", "All");

    expect(mockUnstableCache).toHaveBeenCalledTimes(2);
    expect(mockUnstableCache.mock.calls[0]?.[1]).toContain("analysis-inputs-3");
    expect(mockUnstableCache.mock.calls[1]?.[1]).toEqual([
      "analysis-range-series",
      "user-1",
      "USD",
      "2026-08-24T03:00:00.000Z",
      "All",
    ]);

    vi.useRealTimers();
  });

  it("uses the cached input fill timestamp for default and on-demand ranges", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-24T03:00:00.000Z"));

    await getCachedAnalysisPayload("user-1", "USD");
    vi.advanceTimersByTime(60_000);
    await getCachedAnalysisRangeSeries("user-1", "USD", "All");

    expect(mockComputeAnalysisRangeSeries.mock.calls).toHaveLength(2);
    expect(mockComputeAnalysisRangeSeries.mock.calls[0]?.[4]).toEqual(
      new Date("2026-08-24T03:00:00.000Z"),
    );
    expect(mockComputeAnalysisRangeSeries.mock.calls[1]?.[4]).toEqual(
      new Date("2026-08-24T03:00:00.000Z"),
    );

    vi.useRealTimers();
  });
});
