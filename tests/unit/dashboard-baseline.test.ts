import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The hero and the period-changes card must state the same change since the
 * same snapshot, also after exchange rates moved and after accounts were added.
 * Older periods and the trend chart compare recorded net worth, as History does:
 * a transfer into a new account must not look like a loss there.
 */
type Entry = { value: number; currency: string };
type Row = {
  id: string;
  date: Date;
  createdAt: Date;
  netWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  baseCurrency: string;
  breakdown: Record<string, Entry> | null;
  label: null;
  note: null;
};
type Live = { id: string; type: "ASSET" | "LIABILITY"; totalValueInBaseCurrency: number };

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  accounts: [] as { id: string; type: "ASSET" | "LIABILITY" }[],
  rates: new Map<string, number>(),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ cacheTag: () => {}, cacheLife: () => {} }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    account: { findMany: vi.fn(async () => h.accounts) },
    netWorthSnapshot: {
      findMany: vi.fn(async () => h.rows),
      findFirst: vi.fn(async ({ where }: { where: { date?: Date; baseCurrency?: string } }) =>
        (h.rows as Row[])
          .filter((r) => !where.date || +r.date === +where.date)
          .filter((r) => !where.baseCurrency || r.baseCurrency === where.baseCurrency)
          .sort((a, b) => +b.date - +a.date || +b.createdAt - +a.createdAt)
          .at(0),
      ),
    },
  },
}));
vi.mock("@/lib/services/exchange-rate-service", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/services/exchange-rate-service")>()),
  getAllExchangeRates: vi.fn(async () => h.rates),
}));

const { getFullNormalizedHistory, getLatestSnapshotBaseline } =
  await import("@/lib/services/history-service");
const { heroBaseline } = await import("@/lib/services/net-worth-service");
const { periodChanges } = await import("@/components/dashboard/period-changes");
const { dashboardHistory } = await import("@/components/dashboard/dashboard-history");
const { trendPeriodChange } = await import("@/components/dashboard/trend-chart-utils");

// Tuesday 2026-12-22, noon in Taipei. The week row's baseline is Sunday 12/20.
const now = new Date("2026-12-22T04:00:00Z");
const today = "2026-12-22";

function snapshot(date: string, breakdown: Row["breakdown"], over: Partial<Row> = {}): Row {
  return {
    id: `${date}-${over.baseCurrency ?? "USD"}`,
    date: new Date(`${date}T00:00:00Z`),
    createdAt: new Date(`${date}T00:01:00Z`),
    netWorth: 0,
    totalAssets: 0,
    totalLiabilities: 0,
    baseCurrency: "USD",
    breakdown,
    label: null,
    note: null,
    ...over,
  };
}

const signed = (a: Live) =>
  a.type === "LIABILITY" ? -a.totalValueInBaseCurrency : a.totalValueInBaseCurrency;

/** What each dashboard card, and the History chart, states for the current fixtures. */
async function cards(base: string, live: Live[]) {
  const netWorth = live.reduce((sum, a) => sum + signed(a), 0);
  const latest = await getLatestSnapshotBaseline("u1", base);
  const history = await getFullNormalizedHistory("u1", base);
  const hero = heroBaseline(latest, live);
  const rows = periodChanges(history, netWorth, now, hero);
  const badge = (series: { date: string; netWorth: number }[], date: string) =>
    trendPeriodChange(
      series.filter((s) => s.date >= date),
      netWorth,
      today,
    );
  return {
    hero: hero && { date: hero.date, amount: netWorth - hero.netWorth },
    row: (date: string) => rows.find((r) => r.date === date),
    badge: (date: string) => badge(dashboardHistory(history, now), date),
    // The History page hands the chart the same snapshots, without a projection.
    historyBadge: (date: string) => badge(history, date),
  };
}

/** Hero and period row agree for the snapshot the hero uses; the charts add new accounts. */
async function expectAgreement(base: string, live: Live[], amount: number, newAccounts = 0) {
  const c = await cards(base, live);
  const { date } = c.hero!;
  expect(c.hero!.amount).toBeCloseTo(amount, 2);
  expect(c.row(date)?.amount).toBeCloseTo(amount, 2);
  expect(c.badge(date)?.delta).toBeCloseTo(amount + newAccounts, 2);
  expect(c.historyBadge(date)).toEqual(c.badge(date));
}

beforeEach(() => {
  h.rows = [];
  h.accounts = [
    { id: "bank", type: "ASSET" },
    { id: "broker", type: "ASSET" },
    { id: "card", type: "LIABILITY" },
  ];
  h.rates = new Map([["USD_TWD", 32.67]]);
});

describe("dashboard changes since the same snapshot", () => {
  const breakdown = {
    bank: { value: 1_734_000, currency: "TWD" },
    broker: { value: 50_000, currency: "USD" },
    card: { value: 35_000, currency: "TWD" },
  };
  // Stored on 12/20 at USD/TWD 32.37; the rate is 32.67 now.
  const storedUsd = 50_000 + (1_734_000 - 35_000) / 32.37;

  it("agree in USD after USD/TWD moved", async () => {
    h.rows = [snapshot("2026-12-20", breakdown, { netWorth: storedUsd })];
    // Same balances, plus 1,041 USD in the brokerage account.
    await expectAgreement(
      "USD",
      [
        { id: "bank", type: "ASSET", totalValueInBaseCurrency: 1_734_000 / 32.67 },
        { id: "broker", type: "ASSET", totalValueInBaseCurrency: 51_041 },
        { id: "card", type: "LIABILITY", totalValueInBaseCurrency: 35_000 / 32.67 },
      ],
      1_041,
    );
  });

  it("agree in TWD for a snapshot stored in USD", async () => {
    h.rows = [snapshot("2026-12-20", breakdown, { netWorth: storedUsd })];
    await expectAgreement(
      "TWD",
      [
        { id: "bank", type: "ASSET", totalValueInBaseCurrency: 1_734_000 },
        { id: "broker", type: "ASSET", totalValueInBaseCurrency: 51_041 * 32.67 },
        { id: "card", type: "LIABILITY", totalValueInBaseCurrency: 35_000 },
      ],
      1_041 * 32.67,
    );
  });

  it("use the same row when one day has a snapshot in two currencies", async () => {
    h.rows = [
      snapshot("2026-12-20", { bank: { value: 900, currency: "USD" } }, { netWorth: 900 }),
      snapshot(
        "2026-12-20",
        { bank: { value: 1_000, currency: "USD" } },
        { netWorth: 32_370, baseCurrency: "TWD", createdAt: new Date("2026-12-20T09:00:00Z") },
      ),
    ];
    await expectAgreement(
      "USD",
      [{ id: "bank", type: "ASSET", totalValueInBaseCurrency: 1_100 }],
      200,
    );
  });

  it("hide the hero change when the snapshot's currency has no rate", async () => {
    h.rows = [snapshot("2026-12-20", null, { netWorth: 900, baseCurrency: "EUR" })];
    expect(await getLatestSnapshotBaseline("u1", "USD")).toMatchObject({
      date: "2026-12-20",
      createdAt: "2026-12-20T00:01:00.000Z",
      netWorth: null,
    });
  });

  it("have no baseline without a snapshot", async () => {
    expect(await getLatestSnapshotBaseline("u1", "USD")).toBeNull();
  });
});

describe("accounts added after the snapshot", () => {
  const usd = (value: number) => ({ value, currency: "USD" });
  const bank: Live = { id: "bank", type: "ASSET", totalValueInBaseCurrency: 1_100 };

  it("are not a gain or a loss in the hero and the row with the same baseline", async () => {
    h.rows = [
      snapshot("2026-11-30", { bank: usd(900) }, { netWorth: 900 }),
      snapshot("2026-12-20", { bank: usd(1_000) }, { netWorth: 1_000 }),
    ];
    const live: Live[] = [
      bank,
      { id: "broker", type: "ASSET", totalValueInBaseCurrency: 5_000 },
      { id: "card", type: "LIABILITY", totalValueInBaseCurrency: 300 },
    ];
    await expectAgreement("USD", live, 100, 4_700);
    // The month row has another baseline, so it is the plain difference, like History.
    const c = await cards("USD", live);
    expect(c.row("2026-11-30")?.amount).toBe(4_900);
    expect(c.badge("2026-11-30")?.delta).toBe(4_900);
  });

  it("do not turn a transfer into a loss in older periods", async () => {
    // 500,000 moved from the bank into a broker account opened in December.
    h.rows = [
      snapshot("2025-12-20", { bank: usd(800_000) }, { netWorth: 800_000 }),
      snapshot("2026-11-30", { bank: usd(800_000) }, { netWorth: 800_000 }),
      snapshot("2026-12-20", { bank: usd(300_000), broker: usd(500_000) }, { netWorth: 800_000 }),
    ];
    const live: Live[] = [
      { id: "bank", type: "ASSET", totalValueInBaseCurrency: 300_000 },
      { id: "broker", type: "ASSET", totalValueInBaseCurrency: 500_000 },
    ];
    await expectAgreement("USD", live, 0);
    const c = await cards("USD", live);
    for (const date of ["2025-12-20", "2026-11-30"]) {
      expect(c.row(date)).toMatchObject({ amount: 0, percent: 0 });
      expect(c.badge(date)).toEqual({ delta: 0, pct: 0 });
    }
  });

  it("leave a snapshot without a breakdown as stored", async () => {
    h.rows = [snapshot("2026-12-20", null, { netWorth: 1_000 })];
    const live: Live[] = [bank, { id: "broker", type: "ASSET", totalValueInBaseCurrency: 50 }];
    await expectAgreement("USD", live, 150);
  });
});
