import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";

// Hoisted fixtures so the vi.mock factories can close over them.
interface SnapshotFixture {
  id: string;
  date: Date;
  createdAt: Date;
  netWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  baseCurrency: string;
  breakdown: unknown;
  label: string | null;
  note: string | null;
}
interface CashTransactionFixture {
  amount: number;
  type: "DEPOSIT" | "WITHDRAWAL";
  accountId: string;
}
const h = vi.hoisted(() => ({
  snapshots: [] as SnapshotFixture[],
  accounts: [] as {
    id: string;
    currency: string;
    type: "ASSET" | "LIABILITY";
    isActive?: boolean;
  }[],
  cashTransactions: [] as CashTransactionFixture[],
  rates: new Map<string, number>(),
  liveNetWorth: null as number | null,
  unresolvedRatePairs: [] as string[],
}));

vi.mock("next/cache", () => ({ cacheTag: () => {}, cacheLife: () => {} }));
vi.mock("@/lib/logger", () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    netWorthSnapshot: {
      findMany: vi.fn(async () =>
        h.snapshots.map((s) => ({
          id: s.id,
          date: s.date,
          createdAt: s.createdAt,
          netWorth: s.netWorth,
          totalAssets: s.totalAssets,
          totalLiabilities: s.totalLiabilities,
          baseCurrency: s.baseCurrency,
          breakdown: s.breakdown,
          label: s.label,
          note: s.note,
        })),
      ),
    },
    account: { findMany: vi.fn(async () => h.accounts) },
    cashTransaction: { findMany: vi.fn(async () => h.cashTransactions) },
  },
}));
// Keep resolveRate real (identity path returns 1 for same-currency); only stub
// the bulk loader so no DB/network is hit.
vi.mock("@/lib/services/net-worth-service", () => ({
  getCachedNetWorthSummary: vi.fn(async () =>
    h.liveNetWorth == null
      ? Promise.reject(new Error("no live value"))
      : { netWorth: h.liveNetWorth, unresolvedRatePairs: h.unresolvedRatePairs },
  ),
}));
vi.mock("@/lib/services/exchange-rate-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/exchange-rate-service")>();
  return { ...actual, getAllExchangeRates: vi.fn(async () => h.rates) };
});

import { getProjectionData } from "@/lib/services/projection-service";

describe("getProjectionData annual bucketing", () => {
  beforeEach(() => {
    h.snapshots = [];
    h.accounts = [];
    h.cashTransactions = [];
    h.rates = new Map<string, number>();
    h.liveNetWorth = null;
    h.unresolvedRatePairs = [];
  });

  // Regression for #514: snapshots are stored at UTC-midnight and deduped by
  // their UTC date (`toISOString().split("T")[0]`), so the per-year bucket key
  // must also be UTC. Read with a local getter, a Jan-1-UTC snapshot lands in
  // the prior year for a west-of-UTC server. Force America/New_York (UTC-5) so
  // this fails with the old local-getter code and passes with the fix,
  // regardless of the CI runner's own timezone (UTC).
  describe("under a west-of-UTC timezone (America/New_York)", () => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
      process.env.TZ = "America/New_York";
    });
    afterAll(() => {
      process.env.TZ = originalTz;
    });

    it("buckets a 2026-01-01T00:00:00Z snapshot into year 2026", async () => {
      h.snapshots = [
        {
          id: "2025",
          date: new Date("2025-06-01T00:00:00.000Z"),
          createdAt: new Date("2025-06-01T00:00:00.000Z"),
          netWorth: 500,
          totalAssets: 500,
          totalLiabilities: 0,
          baseCurrency: "USD",
          breakdown: null,
          label: null,
          note: null,
        },
        {
          id: "2026",
          date: new Date("2026-01-01T00:00:00.000Z"),
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          netWorth: 1000,
          totalAssets: 1000,
          totalLiabilities: 0,
          baseCurrency: "USD",
          breakdown: null,
          label: null,
          note: null,
        },
      ];
      const result = await getProjectionData("u1", "USD");
      const years = result.annualSnapshots.map((a) => a.year);
      expect(years).toContain(2026);
      expect(years).not.toContain(2025.5); // sanity
      const y2026 = result.annualSnapshots.find((a) => a.year === 2026);
      expect(y2026?.netWorth).toBe(1000);
    });
  });

  it("dedupes same-day snapshots by target base currency, then latest createdAt", async () => {
    h.snapshots = [
      {
        id: "matching-late",
        date: new Date("2026-03-01T00:00:00.000Z"),
        createdAt: new Date("2026-03-01T12:00:00.000Z"),
        netWorth: 500,
        totalAssets: 500,
        totalLiabilities: 0,
        baseCurrency: "USD",
        breakdown: null,
        label: null,
        note: null,
      },
      {
        id: "nonmatching-latest",
        date: new Date("2026-03-01T00:00:00.000Z"),
        createdAt: new Date("2026-03-01T13:00:00.000Z"),
        netWorth: 999,
        totalAssets: 999,
        totalLiabilities: 0,
        baseCurrency: "EUR",
        breakdown: null,
        label: null,
        note: null,
      },
      {
        id: "matching-early",
        date: new Date("2026-03-01T00:00:00.000Z"),
        createdAt: new Date("2026-03-01T10:00:00.000Z"),
        netWorth: 300,
        totalAssets: 300,
        totalLiabilities: 0,
        baseCurrency: "USD",
        breakdown: null,
        label: null,
        note: null,
      },
    ];

    const result = await getProjectionData("u1", "USD");

    expect(result.latestNetWorth).toBe(500);
    expect(result.annualSnapshots).toEqual([{ year: 2026, netWorth: 500 }]);
  });

  it("starts from the live net worth the dashboard shows, not the last snapshot (#842)", async () => {
    h.snapshots = [
      {
        id: "s1",
        date: new Date("2026-03-01T00:00:00.000Z"),
        createdAt: new Date("2026-02-28T21:30:00.000Z"),
        netWorth: 64_000,
        totalAssets: 64_000,
        totalLiabilities: 0,
        baseCurrency: "USD",
        breakdown: null,
        label: null,
        note: null,
      },
    ];
    h.accounts = [{ id: "a1", currency: "USD", type: "ASSET" }];
    h.liveNetWorth = 61_226;

    const result = await getProjectionData("u1", "USD");

    expect(result.latestNetWorth).toBe(61_226);
    // History keeps the stored snapshot.
    expect(result.annualSnapshots).toEqual([{ year: 2026, netWorth: 64_000 }]);
  });

  it("starts from the live net worth when there is an account but no snapshot yet", async () => {
    h.accounts = [{ id: "a1", currency: "USD", type: "ASSET", isActive: true }];
    h.liveNetWorth = 61_226;
    h.cashTransactions = [{ accountId: "a1", amount: 500, type: "DEPOSIT" }];
    expect(await getProjectionData("u1", "USD")).toEqual({
      latestNetWorth: 61_226,
      trailing12mSavings: 500,
      annualSnapshots: [],
      hasData: true,
      hasAccounts: true,
    });
  });

  it("has nothing to project without an active account", async () => {
    h.liveNetWorth = 0;
    expect(await getProjectionData("u1", "USD")).toMatchObject({
      hasData: false,
      hasAccounts: false,
    });
    h.accounts = [{ id: "a1", currency: "USD", type: "ASSET", isActive: false }];
    expect(await getProjectionData("u1", "USD")).toMatchObject({
      hasData: false,
      hasAccounts: false,
    });
  });

  it("does not project from zero when neither a snapshot nor the live value exists", async () => {
    h.accounts = [{ id: "a1", currency: "USD", type: "ASSET", isActive: true }];
    expect((await getProjectionData("u1", "USD")).hasData).toBe(false);
  });

  it("does not project from a total that is missing an exchange rate", async () => {
    h.accounts = [{ id: "a1", currency: "TWD", type: "ASSET", isActive: true }];
    h.liveNetWorth = 0;
    h.unresolvedRatePairs = ["TWD_USD"];
    expect(await getProjectionData("u1", "USD")).toMatchObject({
      hasData: false,
      hasAccounts: true,
    });
  });

  it("builds projections from latest-rate mixed-currency breakdown values", async () => {
    h.snapshots = [
      {
        id: "mixed",
        date: new Date("2026-03-01T00:00:00.000Z"),
        createdAt: new Date("2026-03-01T12:00:00.000Z"),
        netWorth: 170,
        totalAssets: 250,
        totalLiabilities: 80,
        baseCurrency: "USD",
        breakdown: {
          usd: { value: 100, currency: "USD" },
          eur: { value: 100, currency: "EUR" },
          debt: { value: 10_000, currency: "JPY" },
        },
        label: null,
        note: null,
      },
    ];
    h.accounts = [
      { id: "usd", currency: "USD", type: "ASSET" },
      { id: "eur", currency: "EUR", type: "ASSET" },
      { id: "debt", currency: "JPY", type: "LIABILITY" },
    ];
    h.rates = new Map([
      ["USD_EUR", 0.5],
      ["USD_JPY", 100],
    ]);

    const result = await getProjectionData("u1", "USD");

    expect(result.latestNetWorth).toBe(200);
    expect(result.annualSnapshots).toEqual([{ year: 2026, netWorth: 200 }]);
  });

  it("uses asset, loan, and credit-card directions for trailing savings", async () => {
    h.snapshots = [
      {
        id: "latest",
        date: new Date("2026-03-01T00:00:00.000Z"),
        createdAt: new Date("2026-03-01T12:00:00.000Z"),
        netWorth: 1_000,
        totalAssets: 1_000,
        totalLiabilities: 0,
        baseCurrency: "USD",
        breakdown: null,
        label: null,
        note: null,
      },
    ];
    h.accounts = [
      { id: "asset", currency: "USD", type: "ASSET" },
      { id: "loan", currency: "USD", type: "LIABILITY" },
      { id: "credit-card", currency: "USD", type: "LIABILITY" },
    ];
    h.cashTransactions = [
      { accountId: "asset", amount: 100, type: "DEPOSIT" },
      { accountId: "asset", amount: 20, type: "WITHDRAWAL" },
      { accountId: "loan", amount: 200, type: "DEPOSIT" },
      { accountId: "loan", amount: 50, type: "WITHDRAWAL" },
      { accountId: "credit-card", amount: 40, type: "DEPOSIT" },
      { accountId: "credit-card", amount: 10, type: "WITHDRAWAL" },
    ];

    const result = await getProjectionData("u1", "USD");

    expect(result.trailing12mSavings).toBe(-100);
  });

  it("leaves future-dated cash rows out of trailing savings", async () => {
    const { prisma } = await import("@/lib/prisma");
    await getProjectionData("u1", "USD");
    const where = vi.mocked(prisma.cashTransaction.findMany).mock.calls.at(-1)![0]!.where!;
    const dated = (where.OR as { occurrenceDate?: { lte?: Date } }[])[0].occurrenceDate!;
    expect(dated.lte!.getTime()).toBeLessThanOrEqual(Date.now());
  });
});
