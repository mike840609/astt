import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import pg from "pg";
const url = new URL(process.env.DATABASE_URL ?? "");
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  !url.pathname.endsWith("_asset_tracker_test")
) {
  throw new Error("Integration tests require a local *_asset_tracker_test database");
}
const pool = new pg.Pool({ connectionString: url.href });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const symbol = `PORT-${crypto.randomUUID()}`;
let userId: string;
let otherId: string;
let history: typeof import("@/lib/services/history-service");
let rates: typeof import("@/lib/services/exchange-rate-service");

vi.doMock("next/cache", () => ({ cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.doMock("@/lib/prisma", () => ({ prisma }));

beforeAll(async () => {
  history = await import("@/lib/services/history-service");
  rates = await import("@/lib/services/exchange-rate-service");
  const makeUser = () =>
    prisma.user.create({ data: { email: `portfolio-${crypto.randomUUID()}@unit.test` } });
  userId = (await makeUser()).id;
  otherId = (await makeUser()).id;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [userId, otherId].filter(Boolean) } } });
  await prisma.priceCache.deleteMany({ where: { symbol } });
  await prisma.$disconnect();
  await pool.end();
});

it("reads only each user's final snapshot day per year and keeps same-day currency choices", async () => {
  const row = (date: string, amount: number, baseCurrency = "USD", owner = userId) => ({
    userId: owner,
    date: new Date(date),
    baseCurrency,
    totalAssets: amount,
    netWorth: amount,
    totalLiabilities: 0,
    createdAt: new Date(`${date}T${baseCurrency === "USD" ? "01" : "02"}:00:00Z`),
  });
  await prisma.netWorthSnapshot.createMany({
    data: [
      row("2023-07-04", 30),
      row("2023-12-31", 31),
      row("2023-12-31", 42, "EUR"),
      row("2024-01-01", 53),
      row("2024-02-29", 64),
      row("2023-12-31", 999, "USD", otherId),
      row("2024-12-31", 999, "USD", otherId),
    ],
  });

  const rows = await history.queryYearEndSnapshots(userId);
  expect(rows).toHaveLength(3);
  expect(rows.every((s) => s.createdAt instanceof Date)).toBe(true);
  const values = (currency: string) =>
    history.normalizeSnapshots(rows, new Map(), currency, []).map((s) => [s.date, s.netWorth]);
  expect(values("USD")).toEqual([
    ["2023-12-31", 31],
    ["2024-02-29", 64],
  ]);
  expect(values("EUR")[0]).toEqual(["2023-12-31", 42]);
});

it("selects the same closing snapshot when two non-target currencies tie on capture time", async () => {
  const owner = await prisma.user.create({
    data: { email: `ties-${crypto.randomUUID()}@unit.test` },
  });
  try {
    const date = new Date("2026-08-01");
    await prisma.netWorthSnapshot.createMany({
      data: ["USD", "EUR"].map((baseCurrency, i) => ({
        userId: owner.id,
        date,
        createdAt: date,
        netWorth: i + 1,
        totalAssets: i + 1,
        totalLiabilities: 0,
        baseCurrency,
        breakdown: { [baseCurrency]: { value: i + 1, currency: "JPY", type: "ASSET" } },
      })),
    });
    const annual = await history.queryYearEndSnapshots(owner.id);
    const full = await history.getFullNormalizedHistory(owner.id, "JPY");
    const latest = await history.getLatestSnapshotBaseline(owner.id, "JPY");
    expect(history.normalizeSnapshots(annual, new Map(), "JPY", [])).toEqual(full);
    expect(full[0]?.netWorth).toBe(1);
    expect(latest?.accountIds).toEqual(["USD"]);
  } finally {
    await prisma.user.delete({ where: { id: owner.id } });
  }
});

it("finds warning currencies for open positions and their prices, goals and snapshots of the owner", async () => {
  const owner = otherId;
  const account = async (currency: string, isActive = true, id = owner) =>
    prisma.account.create({
      data: {
        userId: id,
        name: "Broker",
        type: "ASSET",
        category: "BROKERAGE",
        currency,
        isActive,
      },
    });
  const held = await account("XAA");
  const archived = await account("XZZ", false);
  const foreign = await account("XYY", true, userId);
  const position = (accountId: string, currency: string, code: string, quantity = 1) => ({
    accountId,
    currency,
    symbol: code,
    name: code,
    quantity,
    assetType: "STOCK" as const,
  });
  await prisma.holding.createMany({
    data: [
      position(held.id, "XBB", symbol),
      position(held.id, "XCC", "closed", 0),
      position(archived.id, "XDD", "archived"),
      position(foreign.id, "XEE", "foreign"),
    ],
  });
  await prisma.priceCache.create({ data: { symbol, price: 500, currency: "XFF" } });
  await prisma.goal.create({
    data: {
      userId: owner,
      name: "Saving",
      targetCurrency: "XGG",
      targetAmount: 1,
      scope: "NET_WORTH",
    },
  });
  await prisma.netWorthSnapshot.create({
    data: {
      userId: owner,
      date: new Date("2025-01-01"),
      baseCurrency: "XHH",
      netWorth: 1,
      totalAssets: 1,
      totalLiabilities: 0,
    },
  });
  expect(await rates.getUnresolvedRatePairs(owner, "USD")).toEqual([
    "XAA→USD",
    "XBB→USD",
    "XFF→USD",
    "XGG→USD",
    "XHH→USD",
  ]);
});
