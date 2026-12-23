import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import pg from "pg";

// The stored instants outlive the rows they came from, so a backup has to carry
// them, and data from before the table must keep its figures.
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
vi.doMock("@/lib/services/exchange-rate-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/exchange-rate-service")>()),
  refreshExchangeRates: async () => {}, // No network.
}));

let backup: typeof import("@/app/api/settings/data/route");
let getUnpaidHoldingChanges: typeof import("@/lib/services/history-service").getUnpaidHoldingChanges;

beforeAll(async () => {
  backup = await import("@/app/api/settings/data/route");
  ({ getUnpaidHoldingChanges } = await import("@/lib/services/history-service"));
});
beforeEach(async () => {
  userId = (
    await prisma.user.create({ data: { email: `unpaid-${crypto.randomUUID()}@unit.test` } })
  ).id;
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: "unpaid-" } } });
  await prisma.$disconnect();
  await pool.end();
});

const ENTERED = "2026-07-10T04:00:00.000Z";
const BACKDATED = "2026-05-02T04:00:00.000Z";
const RECURRING = "2026-07-11T04:00:00.000Z";
const holding = { name: "Test", quantity: 1, currency: "USD", createdAt: ENTERED };

/** One account with every kind of row, as they were before the table existed. */
const seed = () =>
  prisma.account.create({
    data: {
      userId,
      name: "Broker",
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      holdings: {
        create: [
          {
            ...holding,
            symbol: "STOCK",
            assetType: "STOCK",
            transactions: {
              create: [
                { type: "BUY", quantity: 1, createdAt: BACKDATED },
                { type: "BUY", quantity: 1, createdAt: "2026-07-12T04:00:00.000Z" },
                { type: "BUY", quantity: 1, createdAt: RECURRING, cashDebit: 5 },
                { type: "BUY", quantity: 1, createdAt: RECURRING, materializedAt: RECURRING },
                { type: "SELL", quantity: 1, createdAt: RECURRING, cashDebit: -5 },
                { type: "EDIT", quantity: 1, createdAt: RECURRING, cashDebit: 0 },
              ],
            },
          },
          {
            ...holding,
            symbol: "OPTION",
            assetType: "OPTION",
            transactions: {
              create: { type: "SELL", quantity: 1, note: "Expired", createdAt: RECURRING },
            },
          },
        ],
      },
    },
  });
const EXPECTED = [BACKDATED, ENTERED, "2026-07-12T04:00:00.000Z"];

const instants = async () =>
  (await getUnpaidHoldingChanges(userId)).map((change) => change.changedAt).sort();
const exported = async () => {
  const response = await backup.GET(new Request("http://test"), {});
  expect(response.status).toBe(200);
  return JSON.parse(gunzipSync(Buffer.from(await response.arrayBuffer())).toString());
};
const restore = async (data: unknown) => {
  const response = await backup.POST(
    new Request("http://test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    }),
    {},
  );
  expect(response.status).toBe(200);
};

describe("changes to holdings without cash", () => {
  it("are taken over from existing rows by the migration", async () => {
    await seed();
    const folder = readdirSync("prisma/migrations").find((name) =>
      name.endsWith("_add_unpaid_holding_change"),
    )!;
    const sql = readFileSync(`prisma/migrations/${folder}/migration.sql`, "utf8");
    const backfill = sql.slice(sql.indexOf("WITH entries"));

    // Limited to this user, so other rows in the database stay as they are.
    const limited = backfill.replace(
      'WHERE t."cashDebit" IS NULL',
      `WHERE h."accountId" IN (SELECT "id" FROM "Account" WHERE "userId" = '${userId}') AND t."cashDebit" IS NULL`,
    );
    expect(limited).not.toBe(backfill);
    await prisma.$executeRawUnsafe(limited);

    expect(await instants()).toEqual(EXPECTED);
  });

  it("are read from the transactions of a backup that does not have them", async () => {
    await seed();
    const old = await exported();
    for (const account of old.accounts) delete account.unpaidHoldingChanges;
    await restore({ ...old, version: "1.5" });

    // The backup is newer than the rows, so each keeps its own instant once or more.
    expect([...new Set(await instants())]).toEqual(EXPECTED);
  });

  it("survive a backup and restore exactly, without their transactions", async () => {
    const { id } = await prisma.account.create({
      data: {
        userId,
        name: "Broker",
        type: "ASSET",
        category: "BROKERAGE",
        currency: "USD",
        unpaidHoldingChanges: { create: [{ createdAt: ENTERED }] },
      },
    });
    const data = await exported();
    expect(data.accounts[0].unpaidHoldingChanges).toEqual([{ createdAt: ENTERED }]);
    await restore(data);

    const [change, ...rest] = await getUnpaidHoldingChanges(userId);
    expect(rest).toEqual([]);
    expect(change.changedAt).toBe(ENTERED);
    expect(change.accountId).not.toBe(id); // It belongs to the restored account.
  });

  it("are not made up for a backup that says there were none", async () => {
    await seed(); // Rows, but no stored instants.
    await restore(await exported());

    expect(await instants()).toEqual([]);
  });

  it("belong to one user and go with the account", async () => {
    const { id } = await seed();
    await prisma.unpaidHoldingChange.create({ data: { accountId: id } });
    const owner = userId;
    userId = "someone-else";
    expect(await instants()).toEqual([]);
    userId = owner;
    expect(await instants()).toHaveLength(1);

    await prisma.account.delete({ where: { id } });
    expect(await prisma.unpaidHoldingChange.count({ where: { accountId: id } })).toBe(0);
  });
});
