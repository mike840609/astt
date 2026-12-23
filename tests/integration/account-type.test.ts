import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import pg from "pg";

// Correcting an account's type through the real routes, and what the history
// built from the snapshots taken before the correction says afterwards.
const url = new URL(process.env.DATABASE_URL ?? "");
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  !url.pathname.endsWith("_asset_tracker_test")
) {
  throw new Error("Integration tests require a local *_asset_tracker_test database");
}
const pool = new pg.Pool({ connectionString: url.href });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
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

let accounts: typeof import("@/app/api/accounts/route");
let accountRoute: typeof import("@/app/api/accounts/[id]/route");
let history: typeof import("@/lib/services/history-service");
let createSnapshot: typeof import("@/lib/services/snapshot-service").createSnapshot;

beforeAll(async () => {
  accounts = await import("@/app/api/accounts/route");
  accountRoute = await import("@/app/api/accounts/[id]/route");
  history = await import("@/lib/services/history-service");
  ({ createSnapshot } = await import("@/lib/services/snapshot-service"));
});
beforeEach(async () => {
  userId = (await prisma.user.create({ data: { email: `type-${crypto.randomUUID()}@unit.test` } }))
    .id;
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: "type-" } } });
  await prisma.$disconnect();
  await pool.end();
});

const request = (method: string, body: unknown) =>
  new Request("http://test", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const patch = (id: string, body: object) =>
  accountRoute.PATCH(request("PATCH", body), { params: Promise.resolve({ id }) });
const account = (type: "ASSET" | "LIABILITY", category: string, cashBalance = 0) =>
  prisma.account.create({
    data: { userId, name: "A", type, category: category as never, currency: "USD", cashBalance },
  });
const read = (id: string) => prisma.account.findUniqueOrThrow({ where: { id } });

describe("creating an account", () => {
  it.each([
    ["ASSET", "CREDIT_CARD"],
    ["ASSET", "MORTGAGE"],
    ["LIABILITY", "BANK"],
    ["LIABILITY", "PROPERTY"],
  ])("rejects %s with %s", async (type, category) => {
    const body = { name: "A", type, category, currency: "USD" };
    expect((await accounts.POST(request("POST", body), {})).status).toBe(400);
    expect(await prisma.account.count({ where: { userId } })).toBe(0);
  });

  it.each([
    ["ASSET", "OTHER"],
    ["LIABILITY", "OTHER"],
    ["LIABILITY", "LOAN"],
  ])("accepts %s with %s", async (type, category) => {
    const body = { name: "A", type, category, currency: "USD" };
    expect((await accounts.POST(request("POST", body), {})).status).toBe(201);
  });
});

describe("editing an account", () => {
  it("turns a card entered as an asset into a debt, in the past too", async () => {
    await account("ASSET", "BANK", 1000);
    const debt = await account("LIABILITY", "LOAN", 100);
    await prisma.account.update({ where: { id: debt.id }, data: { sortOrder: 4 } });
    const card = await account("ASSET", "CREDIT_CARD", 300);
    await createSnapshot(userId, "USD", { fresh: true, businessDay: new Date("2026-06-30") });
    const netWorth = async () =>
      (await history.getFullNormalizedHistory(userId, "USD")).map((s) => s.netWorth);
    expect(await netWorth()).toEqual([1200]);

    expect((await patch(card.id, { type: "LIABILITY" })).status).toBe(200);

    // Behind the debts that were already there, not among them at its old place.
    expect(await read(card.id)).toMatchObject({ type: "LIABILITY", sortOrder: 5 });
    expect(await netWorth()).toEqual([600]);
  });

  it("changes name, category and type together", async () => {
    const { id } = await account("ASSET", "BANK");
    const body = { name: "House loan", type: "LIABILITY", category: "MORTGAGE" };
    expect((await patch(id, body)).status).toBe(200);
    expect(await read(id)).toMatchObject(body);
  });

  it("keeps the balance and writes no cash row", async () => {
    const { id } = await account("ASSET", "BANK", 1000);
    expect((await patch(id, { type: "LIABILITY", category: "LOAN" })).status).toBe(200);
    expect(Number((await read(id)).cashBalance)).toBe(1000);
    expect(await prisma.cashTransaction.count({ where: { accountId: id } })).toBe(0);
  });

  it("rejects a category of the other type, sent alone or together", async () => {
    const { id } = await account("ASSET", "BANK");
    expect((await patch(id, { category: "LOAN" })).status).toBe(400);
    expect((await patch(id, { type: "LIABILITY" })).status).toBe(400);
    expect((await patch(id, { type: "LIABILITY", category: "BANK" })).status).toBe(400);
    expect(await read(id)).toMatchObject({ type: "ASSET", category: "BANK" });
  });

  it("still renames and archives an account saved with a mismatch", async () => {
    const { id } = await account("ASSET", "CREDIT_CARD");
    expect((await patch(id, { name: "B" })).status).toBe(200);
    expect((await patch(id, { isActive: false })).status).toBe(200);
  });

  it("keeps an account with holdings an asset that shows them", async () => {
    const { id } = await account("ASSET", "BROKERAGE");
    const holding = await prisma.holding.create({
      data: {
        accountId: id,
        symbol: "X",
        name: "X",
        quantity: 1,
        assetType: "STOCK",
        currency: "USD",
      },
    });
    const refused = await patch(id, { type: "LIABILITY", category: "LOAN" });
    expect(refused.status).toBe(409);
    // The form tells this from "changed while updating" by the code.
    expect((await refused.json()).error.code).toBe("ACCOUNT_HAS_HOLDINGS");
    // The page of a bank account has no list of holdings.
    expect((await patch(id, { category: "BANK" })).status).toBe(409);
    expect((await patch(id, { category: "CRYPTO_WALLET" })).status).toBe(200);

    // Sold out: past snapshots still contain it, so it stays an asset.
    await prisma.holding.update({ where: { id: holding.id }, data: { quantity: 0 } });
    expect((await patch(id, { type: "LIABILITY", category: "LOAN" })).status).toBe(409);
    expect((await patch(id, { category: "BANK" })).status).toBe(200);
  });

  it("does not turn an account that buys on a schedule into a debt", async () => {
    const { id } = await account("ASSET", "BROKERAGE");
    await prisma.recurringInvestment.create({
      data: {
        accountId: id,
        symbol: "X",
        name: "X",
        assetType: "STOCK",
        amount: 1,
        frequency: "MONTHLY",
        startDate: new Date("2027-01-01"),
        nextRunDate: new Date("2027-01-01"),
      },
    });
    expect((await patch(id, { type: "LIABILITY", category: "LOAN" })).status).toBe(409);
  });
});
