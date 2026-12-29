import { describe, it, expect, beforeEach, vi } from "vitest";
import type { NetWorthSummary } from "@/lib/types";

// Shared fixtures, hoisted so the vi.mock factories (themselves hoisted above
// imports) can close over them.
interface GoalFixture {
  id: string;
  userId: string;
  name: string;
  targetAmount: number;
  targetCurrency: string;
  targetDate: Date | null;
  scope: "NET_WORTH" | "ASSETS_ONLY" | "CATEGORY" | "ACCOUNT";
  scopeRefId: string | null;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}
interface SnapshotFixture {
  date: Date;
  netWorth: number;
  totalAssets: number;
  baseCurrency?: string;
  createdAt?: Date;
  breakdown?: Record<string, { value: number; currency: string }>;
}
interface AccountFixture {
  id: string;
  type: "ASSET" | "LIABILITY";
}
const h = vi.hoisted(() => ({
  goals: [] as GoalFixture[],
  snapshots: [] as SnapshotFixture[],
  accounts: [] as AccountFixture[],
  summary: null as NetWorthSummary | null,
  rates: new Map<string, number>(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
function daysAgo(days: number) {
  return new Date(Date.now() - days * DAY_MS);
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: <T>(fn: T): T => fn };
});
vi.mock("next/cache", () => ({ cacheTag: () => {}, cacheLife: () => {} }));
vi.mock("@/lib/logger", () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    goal: { findMany: vi.fn(async () => h.goals) },
    netWorthSnapshot: {
      findMany: vi.fn(async (args?: { where?: { baseCurrency?: string; date?: { gte?: Date } } }) =>
        h.snapshots
          .filter(
            (s) =>
              !args?.where?.baseCurrency || (s.baseCurrency ?? "USD") === args.where.baseCurrency,
          )
          .filter((s) => !args?.where?.date?.gte || s.date >= args.where.date.gte)
          .map((s) => ({
            id: s.date.toISOString(),
            date: s.date,
            createdAt: s.createdAt ?? s.date,
            netWorth: s.netWorth,
            totalAssets: s.totalAssets,
            totalLiabilities: 0,
            baseCurrency: s.baseCurrency ?? "USD",
            breakdown: s.breakdown ?? null,
            label: null,
            note: null,
          })),
      ),
    },
    account: { findMany: vi.fn(async () => h.accounts) },
  },
}));
vi.mock("@/lib/services/net-worth-service", () => ({
  getCachedNetWorthSummary: vi.fn(async () => h.summary),
}));
// Keep resolveRate real (identity path returns 1 for same-currency); only stub
// the bulk loader so no DB/network is hit.
vi.mock("@/lib/services/exchange-rate-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/exchange-rate-service")>();
  return { ...actual, getAllExchangeRates: vi.fn(async () => h.rates) };
});

import { prisma } from "@/lib/prisma";
import { computeGoalProgress, computeGoalsWithProgress } from "@/lib/services/goal-service";

function makeGoal(overrides: Partial<GoalFixture> = {}): GoalFixture {
  return {
    id: "g1",
    userId: "u1",
    name: "Test goal",
    targetAmount: 10_000_000,
    targetCurrency: "USD",
    targetDate: null,
    scope: "NET_WORTH",
    scopeRefId: null,
    sortOrder: 0,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function makeSummary(netWorth: number): NetWorthSummary {
  return {
    totalAssets: netWorth,
    totalLiabilities: 0,
    netWorth,
    baseCurrency: "USD",
    currencyExposure: [],
    accounts: [],
  };
}

describe("goal history reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.goals = [];
    h.accounts = [];
    h.rates = new Map();
    h.summary = makeSummary(300);
    h.snapshots = [
      { date: daysAgo(68), netWorth: 100, totalAssets: 100 },
      { date: daysAgo(1), netWorth: 300, totalAssets: 300 },
    ];
  });

  it("provides dashboard amounts and percentages without projection history", async () => {
    h.goals = [makeGoal({ targetAmount: 20, targetCurrency: "EUR" })];
    h.rates.set("EUR_USD", 20);
    const rows = await computeGoalProgress("u1", "USD");
    expect(rows).toMatchObject([
      {
        currentAmount: 300,
        targetAmountInBase: 400,
        progressPercent: 75,
        isCompleted: false,
      },
    ]);
    expect(prisma.netWorthSnapshot.findMany).not.toHaveBeenCalled();
  });

  it("skips projections when there are no goals", async () => {
    expect(await computeGoalsWithProgress("u1", "USD")).toEqual([]);
    expect(prisma.netWorthSnapshot.findMany).not.toHaveBeenCalled();
  });

  it("skips history if every goal is complete or scoped to a category or account", async () => {
    h.goals = [
      makeGoal({ targetAmount: 250 }),
      makeGoal({ scope: "CATEGORY", scopeRefId: "BANK" }),
      makeGoal({ scope: "ACCOUNT", scopeRefId: "a" }),
    ];
    const goals = await computeGoalsWithProgress("u1", "USD");
    expect(goals.map((g) => g.isCompleted)).toEqual([true, false, false]);
    expect(
      goals.every(
        (g) =>
          g.projectionBlocker === null &&
          g.projectedDateLinear === null &&
          g.projectedDateCAGR === null,
      ),
    ).toBe(true);
    expect(prisma.netWorthSnapshot.findMany).not.toHaveBeenCalled();
  });

  it("uses one bounded history read on both sides of the 30 day projection threshold", async () => {
    h.goals = [makeGoal({ scope: "ASSETS_ONLY", targetAmount: 600 })];
    h.snapshots[0].date = daysAgo(29);
    expect((await computeGoalsWithProgress("u1", "USD"))[0].projectionBlocker).toBe(
      "SHORT_HISTORY",
    );
    expect(prisma.netWorthSnapshot.findMany).toHaveBeenCalledTimes(1);
    vi.clearAllMocks();
    h.snapshots[0].date = daysAgo(30);
    const full = await computeGoalsWithProgress("u1", "USD");
    expect(full[0].projectedDateLinear).not.toBeNull();
    expect(prisma.netWorthSnapshot.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.netWorthSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "u1", date: { gte: expect.any(Date) } } }),
    );
    expect(prisma.account.findMany).toHaveBeenCalledTimes(1);
  });
});

describe("computeGoalsWithProgress projection bounds", () => {
  beforeEach(() => {
    h.goals = [];
    h.snapshots = [];
    h.summary = null;
    h.rates = new Map<string, number>();
  });

  it("returns null linear projection (does not throw RangeError) for a near-flat trend against a huge gap", async () => {
    // +$1 over a 90-day window → dailyChange ≈ 0.011/day; a ~$10M remaining gap
    // makes daysToGoal ≈ 9e8 days, beyond the JS Date range. Pre-fix this
    // 500'd via `.toISOString()` on an Invalid Date.
    h.goals = [makeGoal({ targetAmount: 10_000_000 })];
    h.summary = makeSummary(2); // currentAmount = 2, target = 10M
    h.snapshots = [
      { date: daysAgo(80), netWorth: 1, totalAssets: 1 },
      { date: daysAgo(1), netWorth: 2, totalAssets: 2 },
    ];

    let result: Awaited<ReturnType<typeof computeGoalsWithProgress>>;
    await expect(
      (async () => {
        result = await computeGoalsWithProgress("u1", "USD");
      })(),
    ).resolves.not.toThrow();

    expect(result![0].projectedDateLinear).toBeNull();
  });

  it("returns a valid ISO date for a reasonable trend (happy path unchanged)", async () => {
    // +$10k over a recent window; a $90k gap remains well in range.
    h.goals = [makeGoal({ targetAmount: 200_000 })];
    h.summary = makeSummary(110_000);
    h.snapshots = [
      { date: daysAgo(80), netWorth: 100_000, totalAssets: 100_000 },
      { date: daysAgo(1), netWorth: 110_000, totalAssets: 110_000 },
    ];

    const result = await computeGoalsWithProgress("u1", "USD");
    const linear = result[0].projectedDateLinear;
    expect(linear).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Number.isNaN(Date.parse(linear!))).toBe(false);
  });

  it("projects from snapshots captured before a base-currency switch", async () => {
    h.goals = [makeGoal({ targetAmount: 400 })];
    h.summary = makeSummary(300);
    h.rates = new Map([["TWD_USD", 0.25]]);
    h.snapshots = [
      {
        date: daysAgo(30),
        netWorth: 400,
        totalAssets: 400,
        baseCurrency: "TWD",
      },
      {
        date: daysAgo(1),
        netWorth: 800,
        totalAssets: 800,
        baseCurrency: "TWD",
      },
    ];

    const result = await computeGoalsWithProgress("u1", "USD");

    expect(result[0].projectedDateLinear).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe("goals never count a debt as progress", () => {
  const account = (id: string, type: "ASSET" | "LIABILITY", category: string, value: number) =>
    ({
      id,
      type,
      category,
      totalValueInBaseCurrency: value,
    }) as NetWorthSummary["accounts"][number];

  beforeEach(() => {
    h.snapshots = [];
    h.rates = new Map<string, number>();
    h.summary = {
      ...makeSummary(0),
      accounts: [
        account("card", "LIABILITY", "CREDIT_CARD", 35_000),
        account("lent", "ASSET", "OTHER", 40_000),
        account("borrowed", "LIABILITY", "OTHER", 15_000),
      ],
    };
  });

  it.each([
    ["CATEGORY", "CREDIT_CARD", -35_000],
    ["ACCOUNT", "card", -35_000],
    ["CATEGORY", "OTHER", 25_000],
    ["ACCOUNT", "lent", 40_000],
  ] as const)("%s %s counts %d", async (scope, scopeRefId, current) => {
    h.goals = [makeGoal({ scope, scopeRefId, targetAmount: 50_000 })];
    const [goal] = await computeGoalsWithProgress("u1", "USD");
    expect(goal.currentAmount).toBe(current);
    expect(Math.max(0, goal.progressPercent)).toBe(Math.max(0, current / 500));
    expect(goal.isCompleted).toBe(false);
  });
});

/** Snapshot whose totals follow from its per-account values, as the cron writes them. */
function recorded(days: number, values: Record<string, number>): SnapshotFixture {
  let totalAssets = 0;
  let debt = 0;
  for (const [id, value] of Object.entries(values)) {
    if (h.accounts.find((account) => account.id === id)?.type === "LIABILITY") debt += value;
    else totalAssets += value;
  }
  return {
    date: daysAgo(days),
    netWorth: totalAssets - debt,
    totalAssets,
    breakdown: Object.fromEntries(
      Object.entries(values).map(([id, value]) => [id, { value, currency: "USD" }]),
    ),
  };
}

const daysUntil = (iso: string | null) => (iso ? (Date.parse(iso) - Date.now()) / DAY_MS : null);

describe("computeGoalsWithProgress estimate basis", () => {
  beforeEach(() => {
    h.goals = [makeGoal({ targetAmount: 1_000_000 })];
    h.snapshots = [];
    h.accounts = [
      { id: "bank", type: "ASSET" },
      { id: "new", type: "ASSET" },
      { id: "loan", type: "LIABILITY" },
    ];
    h.summary = null;
    h.rates = new Map<string, number>();
  });

  const project = async () => (await computeGoalsWithProgress("u1", "USD"))[0];

  it("gives no date from two days of history, and says that history is missing", async () => {
    h.summary = makeSummary(110_000);
    h.snapshots = [recorded(1, { bank: 100_000 }), recorded(0, { bank: 110_000 })];

    expect(await project()).toMatchObject({
      projectedDateLinear: null,
      projectedDateCAGR: null,
      projectionBlocker: "SHORT_HISTORY",
    });
  });

  it("starts estimating once the records cover 30 days", async () => {
    h.summary = makeSummary(110_000);
    h.snapshots = [recorded(28, { bank: 100_000 }), recorded(0, { bank: 110_000 })];
    expect(await project()).toMatchObject({
      projectedDateLinear: null,
      projectionBlocker: "SHORT_HISTORY",
    });

    h.snapshots = [recorded(29, { bank: 100_000 }), recorded(0, { bank: 110_000 })];
    const { projectedDateLinear, projectionBlocker } = await project();
    expect(daysUntil(projectedDateLinear)).toBeCloseTo((890_000 / 10_000) * 29, -1);
    expect(projectionBlocker).toBeNull();
  });

  it("does not count the opening value of an account added inside the window", async () => {
    h.summary = makeSummary(610_000);
    h.snapshots = [
      recorded(80, { bank: 100_000 }),
      recorded(41, { bank: 104_000 }),
      recorded(40, { bank: 104_000, new: 500_000 }),
      recorded(0, { bank: 110_000, new: 500_000 }),
    ];
    // 10K in 80 days, not 510K: 390K to go takes 3,120 days, not 61.
    const { projectedDateLinear, projectedDateCAGR } = await project();
    expect(daysUntil(projectedDateLinear)).toBeCloseTo(3_120, -1);
    // 600K -> 610K in 80 days is 7.8% a year: 1M is 6.6 years away.
    expect(daysUntil(projectedDateCAGR)! / 365).toBeCloseTo(6.55, 1);
  });

  it("does not count the opening value of a debt as a loss", async () => {
    h.summary = makeSummary(-190_000);
    h.goals = [makeGoal({ targetAmount: 10_000 })];
    h.snapshots = [
      recorded(80, { bank: 100_000 }),
      recorded(40, { bank: 100_000, loan: 300_000 }),
      recorded(0, { bank: 110_000, loan: 300_000 }),
    ];
    // 200K to go at 10K in 80 days.
    expect(daysUntil((await project()).projectedDateLinear)).toBeCloseTo(1_600, -1);

    // The loan never moved the assets, so an assets-only goal ignores it.
    h.goals = [makeGoal({ targetAmount: 210_000, scope: "ASSETS_ONLY" })];
    h.summary = { ...makeSummary(-190_000), totalAssets: 110_000 };
    expect(daysUntil((await project()).projectedDateLinear)).toBeCloseTo(800, -1);
  });

  it("keeps the pace when money moves from an existing account into a new one", async () => {
    h.summary = makeSummary(530_000);
    h.snapshots = [
      recorded(80, { bank: 500_000 }),
      recorded(41, { bank: 515_000 }),
      recorded(40, { bank: 115_000, new: 400_000 }),
      recorded(0, { bank: 130_000, new: 400_000 }),
    ];
    // 30K in 80 days: 470K to go takes 1,253 days.
    expect(daysUntil((await project()).projectedDateLinear)).toBeCloseTo(1_253, -1);
  });

  it("starts at the first day with money, not at an empty snapshot before it", async () => {
    // The daily job also records users who have no accounts yet.
    const empty = (days: number) => ({ date: daysAgo(days), netWorth: 0, totalAssets: 0 });
    h.summary = makeSummary(110_000);
    h.snapshots = [
      { ...empty(80), breakdown: {} },
      recorded(79, { bank: 100_000 }),
      recorded(0, { bank: 110_000 }),
    ];
    // 10K in 79 days: 890K to go takes 7,031 days, not 648.
    const { projectedDateLinear, projectedDateCAGR } = await project();
    expect(daysUntil(projectedDateLinear)).toBeCloseTo(7_031, -1);
    expect(projectedDateCAGR).not.toBeNull();

    // Forty days of records, but only five with accounts in them.
    h.summary = makeSummary(610_000);
    h.snapshots = [
      { ...empty(40), breakdown: {} },
      { ...empty(20), breakdown: {} },
      recorded(5, { bank: 100_000 }),
      recorded(4, { bank: 100_000, new: 500_000 }),
      recorded(0, { bank: 110_000, new: 500_000 }),
    ];
    expect(await project()).toMatchObject({
      projectedDateLinear: null,
      projectedDateCAGR: null,
      projectionBlocker: "SHORT_HISTORY",
    });

    h.snapshots = [
      { ...empty(40), breakdown: {} },
      { ...empty(0), breakdown: {} },
    ];
    expect((await project()).projectionBlocker).toBe("SHORT_HISTORY");
  });

  it("keeps older records that have totals but no breakdown", async () => {
    h.summary = makeSummary(110_000);
    h.snapshots = [
      { date: daysAgo(80), netWorth: 100_000, totalAssets: 100_000 },
      recorded(0, { bank: 110_000 }),
    ];
    expect(daysUntil((await project()).projectedDateLinear)).toBeCloseTo(7_120, -1);
  });

  it("ignores an account that was added by mistake and deleted again", async () => {
    h.summary = makeSummary(110_000);
    h.snapshots = [
      recorded(80, { bank: 100_000 }),
      recorded(41, { bank: 105_000 }),
      recorded(40, { bank: 105_000, deleted: 5_000_000 }),
      recorded(39, { bank: 105_000 }),
      recorded(0, { bank: 110_000 }),
    ];
    expect(daysUntil((await project()).projectedDateLinear)).toBeCloseTo(
      (890_000 / 10_000) * 80,
      -1,
    );
  });

  it("says when the pace gives no date, and stays silent when no estimate applies", async () => {
    h.summary = makeSummary(90_000);
    h.snapshots = [recorded(80, { bank: 100_000 }), recorded(0, { bank: 90_000 })];
    expect(await project()).toMatchObject({
      projectedDateLinear: null,
      projectedDateCAGR: null,
      projectionBlocker: "NO_PACE",
    });

    h.goals = [
      makeGoal({ targetAmount: 50_000 }), // completed
      makeGoal({ scope: "CATEGORY", scopeRefId: "BANK" }), // never estimated
    ];
    h.snapshots = [];
    const goals = await computeGoalsWithProgress("u1", "USD");
    expect(goals.map((goal) => goal.projectionBlocker)).toEqual([null, null]);
  });
});
