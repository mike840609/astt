import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import pg from "pg";

// A 2.1.0 export serializes Decimal values below 1e-7 in scientific notation.
// Restoring that unchanged backup through the API must preserve signed cash and
// eight-place precision in the database.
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
let backup: typeof import("@/app/api/settings/data/route");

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

beforeAll(async () => {
  backup = await import("@/app/api/settings/data/route");
});
beforeEach(async () => {
  userId = (
    await prisma.user.create({ data: { email: `decimal-${crypto.randomUUID()}@unit.test` } })
  ).id;
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: "decimal-" } } });
  await prisma.$disconnect();
  await pool.end();
});

const SIGNED_CASH = "-123456789012345.12345678";
const TINY_QUANTITY = "0.00000001";
const TINY_PRICE = "0.00000012";

async function seed() {
  await prisma.account.create({
    data: {
      userId,
      name: "Legacy Brokerage",
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      cashBalance: SIGNED_CASH,
      holdings: {
        create: {
          symbol: "BTC",
          name: "Bitcoin",
          quantity: TINY_QUANTITY,
          currency: "USD",
          assetType: "CRYPTO",
          transactions: {
            create: {
              type: "BUY",
              quantity: TINY_QUANTITY,
              unitPrice: TINY_PRICE,
              cashDebit: SIGNED_CASH,
            },
          },
        },
      },
      cashTransactions: {
        create: { type: "EDIT", amount: SIGNED_CASH },
      },
    },
  });
}

async function exportUnchanged() {
  const response = await backup.GET(new Request("http://test"), {});
  expect(response.status).toBe(200);
  return gunzipSync(Buffer.from(await response.arrayBuffer())).toString("utf8");
}

async function restore(body: BodyInit, contentType: string) {
  return backup.POST(
    new Request("http://test", {
      method: "POST",
      headers: { "content-type": contentType },
      body,
    }),
    {},
  );
}

describe("2.1.0 backup Decimal precision through /api/settings/data", () => {
  it.each([
    ["JSON", "application/json", (text: string) => text],
    ["gzip", "application/gzip", (text: string) => gzipSync(text)],
  ])(
    "restores the unchanged exported %s backup with scientific decimals intact",
    async (_label, contentType, encode) => {
      await seed();
      const text = await exportUnchanged();
      const data = JSON.parse(text);
      expect(data.version).toBe("1.6");
      expect(data.accounts[0].cashBalance).toBe(SIGNED_CASH);
      expect(data.accounts[0].holdings[0].quantity).toBe("1e-8");
      expect(data.accounts[0].holdings[0].transactions[0].unitPrice).toBe("1.2e-7");
      expect(text).toContain(`"cashBalance":"${SIGNED_CASH}"`);

      const response = await restore(encode(text), contentType);

      expect(response.status).toBe(200);
      const restored = await prisma.account.findFirstOrThrow({
        where: { userId, name: "Legacy Brokerage" },
        include: { holdings: { include: { transactions: true } }, cashTransactions: true },
      });
      expect(restored.cashBalance.toFixed(8)).toBe(SIGNED_CASH);
      expect(restored.holdings).toHaveLength(1);
      expect(restored.holdings[0].quantity.toFixed(8)).toBe(TINY_QUANTITY);
      expect(restored.holdings[0].transactions).toHaveLength(1);
      expect(restored.holdings[0].transactions[0].unitPrice?.toFixed(8)).toBe(TINY_PRICE);
      expect(restored.holdings[0].transactions[0].cashDebit?.toFixed(8)).toBe(SIGNED_CASH);
      expect(restored.cashTransactions).toHaveLength(1);
      expect(restored.cashTransactions[0].amount.toFixed(8)).toBe(SIGNED_CASH);
    },
  );

  it("rejects an out-of-range scientific backup before replacing existing data", async () => {
    await seed();
    const data = JSON.parse(await exportUnchanged());
    data.accounts[0].cashBalance = "1e15";

    const response = await restore(JSON.stringify(data), "application/json");

    expect(response.status).toBe(400);
    const accounts = await prisma.account.findMany({ where: { userId } });
    expect(accounts).toHaveLength(1);
    expect(accounts[0].name).toBe("Legacy Brokerage");
    expect(accounts[0].cashBalance.toFixed(8)).toBe(SIGNED_CASH);
  });
  it.each([
    ["strike", "99999999999999.99999"],
    ["strike", "-9.999999999999999999e13"],
    ["unitPrice", "1e-324"],
    ["unitPrice", "4.99999999999999999999e-9"],
    ["cashBalance", "999999999999999.999999995"],
    ["cashBalance", "-9.999999999999999999999999e14"],
    ["cashBalance", "1." + "0".repeat(16384) + "e0"],
    ["totalAssets", "999999999999999.995"],
    ["totalLiabilities", "999999999999999.995"],
    ["netWorth", "-999999999999999.995"],
  ])("rejects %s invalid stored value (%#) before replacement", async (field, value) => {
    await seed();
    const data = JSON.parse(await exportUnchanged());
    const original = await prisma.account.findFirstOrThrow({ where: { userId } });
    const holding = data.accounts[0].holdings[0];
    if (field === "strike") {
      holding.assetType = "OPTION";
      holding.strike = value;
    } else if (field === "unitPrice") {
      holding.transactions[0].unitPrice = value;
    } else if (field === "cashBalance") {
      data.accounts[0].cashBalance = value;
    } else {
      data.snapshots = [
        {
          date: "2026-01-01T00:00:00.000Z",
          totalAssets: "0",
          totalLiabilities: "0",
          netWorth: "0",
          baseCurrency: "USD",
          [field]: value,
        },
      ];
    }

    const response = await restore(JSON.stringify(data), "application/json");

    expect(response.status).toBe(400);
    const persisted = await prisma.account.findFirstOrThrow({ where: { userId } });
    expect(persisted.id).toBe(original.id);
    expect(persisted.cashBalance.toFixed(8)).toBe(SIGNED_CASH);
  });

  it("keeps stored magnitude boundaries and smallest rounded positive unit price importable", async () => {
    await seed();
    const data = JSON.parse(await exportUnchanged());
    const holding = data.accounts[0].holdings[0];
    holding.assetType = "OPTION";
    holding.strike = "99999999999999.9999";
    holding.transactions[0].unitPrice = "5e-9";
    data.accounts[0].cashBalance = "999999999999999.999999994";
    data.snapshots = [
      {
        date: "2026-01-01T00:00:00.000Z",
        totalAssets: "999999999999999.994",
        totalLiabilities: "0",
        netWorth: "999999999999999.994",
        baseCurrency: "USD",
      },
    ];
    const response = await restore(JSON.stringify(data), "application/json");
    expect(response.status).toBe(200);

    const restored = await prisma.holding.findFirstOrThrow({
      where: { account: { userId } },
      include: { transactions: true },
    });
    expect(restored.strike?.toFixed(4)).toBe("99999999999999.9999");
    expect(restored.transactions[0].unitPrice?.toFixed(8)).toBe("0.00000001");

    const persistedAccount = await prisma.account.findFirstOrThrow({ where: { userId } });
    expect(persistedAccount.cashBalance.toFixed(8)).toBe("999999999999999.99999999");
    const snapshot = await prisma.netWorthSnapshot.findFirstOrThrow({ where: { userId } });
    expect(snapshot.totalAssets.toFixed(2)).toBe("999999999999999.99");
    expect(snapshot.netWorth.toFixed(2)).toBe("999999999999999.99");

    const unchanged = await exportUnchanged();
    expect((await restore(unchanged, "application/json")).status).toBe(200);
  });
  it("rejects a snapshot exceeding its import ceiling after currency conversion without replacing data", async () => {
    await seed();
    const original = await prisma.account.findFirstOrThrow({ where: { userId } });
    // XTS is a reserved test currency. The exchange refresh is mocked, so no
    // external network or existing currency rate is needed.
    const rateKey = { fromCurrency: "USD", toCurrency: "XTS" };
    await prisma.exchangeRate.create({ data: { ...rateKey, rate: "30" } });
    try {
      const data = JSON.parse(await exportUnchanged());
      data.settings = { baseCurrency: "XTS", locale: "en-US" };
      data.snapshots = [
        {
          date: "2026-01-01T00:00:00.000Z",
          totalAssets: "99999999999999.99",
          totalLiabilities: "0",
          netWorth: "0",
          baseCurrency: "USD",
        },
      ];
      const response = await restore(JSON.stringify(data), "application/json");
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: {
          message: expect.stringContaining("totalAssets: Value exceeds supported precision"),
        },
      });
      const persisted = await prisma.account.findFirstOrThrow({ where: { userId } });
      expect(persisted.id).toBe(original.id);
      expect(persisted.cashBalance.toFixed(8)).toBe(SIGNED_CASH);
      expect(await prisma.netWorthSnapshot.count({ where: { userId } })).toBe(0);
    } finally {
      await prisma.exchangeRate.delete({ where: { fromCurrency_toCurrency: rateKey } });
    }
  });
  it("accepts large leading zero and compensated exponent forms without forbidding ordinary zero rounding", async () => {
    await seed();
    const data = JSON.parse(await exportUnchanged());
    data.accounts[0].cashBalance = "0".repeat(150_000) + "1e0";
    data.accounts[0].holdings[0].quantity = "1" + "0".repeat(1_000) + "e-1000";
    data.accounts[0].cashTransactions[0].amount = "1e-324";
    expect((await restore(JSON.stringify(data), "application/json")).status).toBe(200);
    const restored = await prisma.account.findFirstOrThrow({
      where: { userId },
      include: { holdings: true, cashTransactions: true },
    });
    expect(restored.cashBalance.toFixed(8)).toBe("1.00000000");
    expect(restored.holdings[0].quantity.toFixed(8)).toBe("1.00000000");
    expect(restored.cashTransactions[0].amount.toFixed(8)).toBe("0.00000000");
    expect((await restore(await exportUnchanged(), "application/json")).status).toBe(200);
  });
});
