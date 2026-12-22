import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import pg from "pg";

// The contribution rule end to end: real rows written by the real routes, real
// snapshots, and the analysis read back from them.
const url = new URL(process.env.DATABASE_URL ?? "");
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  !url.pathname.endsWith("_asset_tracker_test")
) {
  throw new Error("Integration tests require a local *_asset_tracker_test database");
}
const pool = new pg.Pool({ connectionString: url.href });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const SYMBOL = `T${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
let userId: string;

vi.doMock("next/cache", () => ({
  cacheTag: () => {},
  cacheLife: () => {},
  revalidateTag: () => {},
}));
vi.doMock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: () => {},
}));
vi.doMock("@/lib/prisma", () => ({ prisma }));
vi.doMock("@/lib/api-handler", () => ({
  withAuth: (handler: (...args: unknown[]) => Promise<Response>) => (req: Request, ctx: unknown) =>
    handler(req, ctx, userId, { kind: "formal", userId }),
}));

let accountsRoute: typeof import("@/app/api/accounts/route");
let accountRoute: typeof import("@/app/api/accounts/[id]/route");
let holdings: typeof import("@/app/api/accounts/[id]/holdings/route");
let sellRoute: typeof import("@/app/api/accounts/[id]/holdings/sell/route");
let history: typeof import("@/lib/services/history-service");
let createSnapshot: typeof import("@/lib/services/snapshot-service").createSnapshot;
let computeAnalysisRangeSeries: typeof import("@/lib/services/analysis-series-service").computeAnalysisRangeSeries;

beforeAll(async () => {
  accountsRoute = await import("@/app/api/accounts/route");
  accountRoute = await import("@/app/api/accounts/[id]/route");
  holdings = await import("@/app/api/accounts/[id]/holdings/route");
  sellRoute = await import("@/app/api/accounts/[id]/holdings/sell/route");
  history = await import("@/lib/services/history-service");
  ({ createSnapshot } = await import("@/lib/services/snapshot-service"));
  ({ computeAnalysisRangeSeries } = await import("@/lib/services/analysis-series-service"));
});
beforeEach(async () => {
  userId = (await prisma.user.create({ data: { email: `flows-${crypto.randomUUID()}@unit.test` } }))
    .id;
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: "flows-" } } });
  await prisma.priceCache.deleteMany({ where: { symbol: SYMBOL } });
  await prisma.$disconnect();
  await pool.end();
});

const request = (method: string, body?: unknown) =>
  new Request("http://test", {
    method,
    headers: { "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
const at = (id: string) => ({ params: Promise.resolve({ id }) });

type AccountInput = Omit<Parameters<typeof prisma.account.create>[0]["data"], "user" | "userId">;
const account = (data: Partial<AccountInput>) =>
  prisma.account.create({
    data: {
      userId,
      name: "Test",
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      ...data,
    } as never,
  });

/** The 05:30 Taipei cron run of `date`. */
async function snapshot(date: string) {
  const { id } = await createSnapshot(userId, "USD", { fresh: true, businessDay: new Date(date) });
  await prisma.netWorthSnapshot.update({
    where: { id },
    data: { createdAt: new Date(Date.parse(date) - 150 * 60_000) },
  });
}

/** Moves the rows the routes just wrote (stamped now) to noon Taipei of `date`. */
async function enteredOn(date: string) {
  const createdAt = new Date(`${date}T04:00:00.000Z`);
  const justNow = { gt: new Date(Date.now() - 60_000) };
  await prisma.cashTransaction.updateMany({
    where: { account: { userId }, createdAt: justNow },
    data: { createdAt },
  });
  await prisma.holdingTransaction.updateMany({
    where: { holding: { account: { userId } }, createdAt: justNow },
    data: { createdAt },
  });
  await prisma.holding.updateMany({
    where: { account: { userId }, createdAt: justNow },
    data: { createdAt },
  });
}

async function analysis() {
  const [normalized, raw, unpaidHoldingChanges, flows] = await Promise.all([
    history.getFullNormalizedHistory(userId, "USD"),
    history.getRawHistoryWithBreakdown(userId, "USD"),
    history.getUnpaidHoldingChanges(userId),
    history.getAccountCashFlowRows(userId, "USD"),
  ]);
  const series = computeAnalysisRangeSeries(
    normalized,
    { ...raw, unpaidHoldingChanges },
    flows,
    "6M",
    new Date("2026-08-20T04:00:00Z"),
  );
  const month = (key: string) => {
    const b = series.cashFlowBuckets.find((bucket) => bucket.monthKey === key)!;
    return [b.contributions, b.marketPerformance];
  };
  return { series, normalized, july: month("2026-07"), august: month("2026-08") };
}

describe("balance edits", () => {
  it("count on cash and debt accounts and stay market on a home", async () => {
    const bank = await account({ category: "BANK", cashBalance: 100_000 });
    const home = await account({ category: "PROPERTY", cashBalance: 10_000_000 });
    const card = await account({ type: "LIABILITY", category: "CREDIT_CARD", cashBalance: 10_000 });
    await snapshot("2026-06-30");
    for (const [id, cashBalance] of [
      [bank.id, 200_000],
      [home.id, 11_000_000],
      [card.id, 30_000],
    ] as const) {
      expect((await accountRoute.PATCH(request("PATCH", { cashBalance }), at(id))).status).toBe(
        200,
      );
    }
    await enteredOn("2026-07-10");
    await snapshot("2026-07-11");

    expect((await analysis()).july).toEqual([80_000, 1_000_000]); // +100k −20k / +1M
  });
});

describe("deleting an account", () => {
  async function seed() {
    const gone = await account({ category: "BANK", cashBalance: 400_000 });
    const debt = await account({ type: "LIABILITY", category: "LOAN", cashBalance: 50_000 });
    await account({ category: "BANK", cashBalance: 1 });
    await snapshot("2026-06-30");
    await prisma.account.update({ where: { id: gone.id }, data: { cashBalance: 500_000 } });
    await snapshot("2026-07-11");
    // Snapshots from before entries carried a type.
    await prisma.$executeRaw`
      UPDATE "NetWorthSnapshot" SET "breakdown" = (
        SELECT jsonb_object_agg(key, value - 'type') FROM jsonb_each("breakdown")
      ) WHERE "userId" = ${userId}`;
    return { gone, debt };
  }

  it("keeps its type on every snapshot, so it never becomes market performance", async () => {
    const { gone } = await seed();

    expect((await accountRoute.DELETE(request("DELETE"), at(gone.id))).status).toBe(200);
    await snapshot("2026-08-02");

    const { july, august, normalized } = await analysis();
    expect(july).toEqual([100_000, 0]);
    expect(august).toEqual([-500_000, 0]);
    expect(normalized.map((s) => s.netWorth)).toEqual([350_001, 450_001, -49_999]);
  });

  it("does the same for a bulk delete with a debt in it", async () => {
    const { gone, debt } = await seed();

    const response = await accountsRoute.DELETE(request("DELETE", { ids: [gone.id, debt.id] }), {});
    expect(response.status).toBe(200);
    await snapshot("2026-08-02");

    const entries = await prisma.netWorthSnapshot.findMany({ where: { userId } });
    const first = entries.find((s) => s.date.toISOString().startsWith("2026-06-30"))!.breakdown;
    expect(first).toMatchObject({
      [gone.id]: { value: 400_000, currency: "USD", type: "ASSET" },
      [debt.id]: { value: 50_000, currency: "USD", type: "LIABILITY" },
    });
    expect((await analysis()).august).toEqual([-450_000, 0]);
  });

  it("does not touch another user's snapshots or accounts", async () => {
    const { gone } = await seed();
    const owner = userId;
    userId = (
      await prisma.user.create({ data: { email: `flows-${crypto.randomUUID()}@unit.test` } })
    ).id;

    expect((await accountRoute.DELETE(request("DELETE"), at(gone.id))).status).toBe(404);

    const [s] = await prisma.netWorthSnapshot.findMany({ where: { userId: owner } });
    expect((s.breakdown as Record<string, object>)[gone.id]).not.toHaveProperty("type");
  });
});

describe("holdings", () => {
  const price = (value: number) =>
    prisma.priceCache.upsert({
      where: { symbol: SYMBOL },
      update: { price: value },
      create: { symbol: SYMBOL, price: value, currency: "USD" },
    });
  async function broker() {
    const { id } = await account({ cashBalance: 500_000 });
    await price(500);
    await snapshot("2026-06-30");
    return id;
  }
  const buy = async (id: string, payFromCash: boolean) => {
    const body = {
      symbol: SYMBOL,
      name: "Test",
      assetType: "STOCK",
      currency: "USD",
      quantity: 1000,
      unitPrice: 500,
      payFromCash,
    };
    const response = await holdings.POST(request("POST", body), at(id));
    expect(response.status).toBe(201);
    return (await response.json()).data.id as string;
  };

  it("count as money in when added without cash (scenario 1)", async () => {
    const id = await broker();
    await buy(id, false);
    await enteredOn("2026-07-10");
    await snapshot("2026-07-11");

    const { july, series } = await analysis();
    expect(july).toEqual([500_000, 0]);
    expect(series.investmentReturnPct).toBe(0);
  });

  it("count as nothing when bought from and sold into cash (scenarios 2 and 5)", async () => {
    const id = await broker();
    const holdingId = await buy(id, true);
    await enteredOn("2026-07-10");
    await snapshot("2026-07-11");
    const sale = { id: holdingId, quantity: 1000, unitPrice: 500 };
    expect((await sellRoute.POST(request("POST", sale), at(id))).status).toBe(200);
    await enteredOn("2026-08-10");
    await snapshot("2026-08-11");

    const { july, august } = await analysis();
    expect(july).toEqual([0, 0]);
    expect(august).toEqual([0, 0]);
  });

  it("count a sale whose money went elsewhere as money out", async () => {
    const id = await broker();
    const holdingId = await buy(id, true);
    await enteredOn("2026-07-10");
    await snapshot("2026-07-11");
    const sale = { id: holdingId, quantity: 1000, unitPrice: 500, toCash: false };
    expect((await sellRoute.POST(request("POST", sale), at(id))).status).toBe(200);
    await enteredOn("2026-08-10");
    await snapshot("2026-08-11");

    expect((await analysis()).august).toEqual([-500_000, 0]);
  });

  it("count as nothing for a split (scenario 13), and later prices stay market", async () => {
    const id = await broker();
    const holdingId = await buy(id, true);
    await enteredOn("2026-07-10");
    await snapshot("2026-07-11");
    const split = { id: holdingId, quantity: 2000, isSplit: true };
    expect((await holdings.PATCH(request("PATCH", split), at(id))).status).toBe(200);
    await enteredOn("2026-07-12");
    await price(250);
    await snapshot("2026-07-13");
    await price(275);
    await snapshot("2026-08-11");

    const { july, august } = await analysis();
    expect(july).toEqual([0, 0]);
    expect(august).toEqual([0, 50_000]);
  });

  it("count as nothing when a recurring rule bought them (scenario 14)", async () => {
    const id = await broker();
    const holding = await prisma.holding.create({
      data: {
        accountId: id,
        symbol: SYMBOL,
        name: "Test",
        quantity: 0,
        assetType: "STOCK",
        currency: "USD",
      },
    });
    const day = new Date("2026-07-10");
    const post = (cashDebit: number | null) =>
      prisma.$transaction([
        prisma.holdingTransaction.create({
          data: {
            holdingId: holding.id,
            type: "BUY",
            quantity: 100,
            unitPrice: 500,
            cashDebit, // null on rows from before the column existed
            occurrenceDate: day,
            createdAt: day,
            materializedAt: new Date("2026-07-09T21:30:00Z"),
          },
        }),
        prisma.holding.update({
          where: { id: holding.id },
          data: { quantity: { increment: 100 } },
        }),
        prisma.account.update({ where: { id }, data: { cashBalance: { decrement: 50_000 } } }),
      ]);
    await prisma.holding.update({
      where: { id: holding.id },
      data: { createdAt: new Date("2026-07-09T21:30:00Z") },
    });
    await post(50_000);
    await post(null);
    await snapshot("2026-07-11");

    expect((await analysis()).july).toEqual([0, 0]);
  });
});
