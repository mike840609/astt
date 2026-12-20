import { describe, expect, it, vi } from "vitest";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";

const reads = vi.hoisted(() => ({
  accounts: vi.fn(),
  holdings: vi.fn(),
  prices: vi.fn(),
  rates: new Map<string, number>(),
  tag: vi.fn(),
}));
vi.mock("next/cache", () => ({ cacheTag: reads.tag, cacheLife: vi.fn() }));
vi.mock("@/lib/api-handler", () => ({
  withAuth:
    (handler: (req: Request, ctx: unknown, userId: string) => Promise<Response>) =>
    (req: Request, ctx: unknown) =>
      handler(req, ctx, "user1"),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    account: { findMany: reads.accounts },
    holding: { findMany: reads.holdings },
    priceCache: { findMany: reads.prices },
  },
}));
vi.mock("@/lib/services/exchange-rate-service", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/services/exchange-rate-service")>();
  return { ...actual, getAllExchangeRates: vi.fn(async () => reads.rates) };
});

const { GET } = await import("@/app/api/command-search/preview/route");
const { getCommandPreviews } = await import("@/lib/services/command-preview-service");
const account = { id: "a", cashBalance: new Decimal("1.25"), currency: "TWD" };
const holding = {
  id: "h",
  symbol: "TEST",
  quantity: new Decimal(2),
  currency: "USD",
  assetType: "STOCK",
};
const tx = (id: string, type: string, quantity: string, price: string | null) => ({
  id,
  type,
  quantity: new Decimal(quantity),
  unitPrice: price === null ? null : new Decimal(price),
  createdAt: new Date("2026-02-02"),
  occurrenceDate: null as Date | null,
});

function mockHolding({
  transactions,
  ...position
}: typeof holding & { transactions: ReturnType<typeof tx>[]; contractMultiplier?: number }) {
  reads.accounts.mockResolvedValue([{ ...account, holdings: [position] }]);
  reads.holdings.mockResolvedValue([
    { id: position.id, quantity: position.quantity, transactions },
  ]);
}

describe("desktop portfolio previews", () => {
  it("scopes the response to the session, applies FX and returns only the projected values", async () => {
    reads.rates.set("USD_TWD", 32);
    mockHolding({
      ...holding,
      transactions: [
        tx("3", "SELL", "1", null),
        tx("2", "BUY", "2", "25"),
        tx("1", "BUY", "1", "10"),
      ],
    });
    reads.prices.mockResolvedValue([{ symbol: "TEST", price: new Decimal(30), currency: "USD" }]);
    const response = await GET(
      new Request("http://unit.test/api/command-search/preview?userId=other"),
      undefined,
    );
    expect(reads.accounts).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user1", isActive: true } }),
    );
    expect(reads.holdings).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { account: { userId: "user1", isActive: true }, quantity: { gt: 0 } },
      }),
    );
    expect(reads.tag).toHaveBeenCalledWith("holding-costs:user1");
    expect(reads.tag.mock.calls.flat()).toEqual(
      expect.arrayContaining(["accounts", "accounts:user1", "prices", "prices:user1"]),
    );
    expect(response.headers.get("cache-control")).toEqual("private, no-store");
    expect(await response.json()).toEqual({
      data: {
        "account-a": {
          kind: "account",
          currency: "TWD",
          total: "1921.25",
          cash: "1.25",
          invested: "1920",
          count: 1,
        },
        "holding-h": {
          kind: "holding",
          currency: "USD",
          costCurrency: "USD",
          marketValue: "60",
          quantity: "2",
          price: "30",
          averageCost: "20",
          returnRatio: "0.5",
          multiplier: null,
        },
      },
    });
  });

  it("keeps fractional positions exact through the shared account cache", async () => {
    const quantity = "123456789.12345678";
    mockHolding({
      ...holding,
      quantity: new Decimal(quantity),
      transactions: [tx("1", "BUY", quantity, "1")],
    });
    reads.prices.mockResolvedValue([{ symbol: "TEST", price: new Decimal(2), currency: "USD" }]);
    const result = await getCommandPreviews("user1");
    expect(result["holding-h"]).toMatchObject({
      quantity,
      marketValue: "246913578.24691356",
      averageCost: "1",
    });
  });

  it("handles options, a full exit and late materialization by effective date", async () => {
    reads.rates.set("USD_TWD", 32);
    mockHolding({
      ...holding,
      assetType: "OPTION",
      currency: "TWD",
      contractMultiplier: 50,
      transactions: [
        tx("1", "SELL", "1", null),
        tx("2", "BUY", "2", "320"),
        { ...tx("3", "BUY", "1", null), occurrenceDate: new Date("2026-02-01") },
      ],
    });
    reads.prices.mockResolvedValue([{ symbol: "TEST", price: new Decimal(8), currency: "USD" }]);
    const result = await getCommandPreviews("user1");
    expect(result["holding-h"]).toMatchObject({
      marketValue: "800",
      averageCost: "320",
      multiplier: 50,
      returnRatio: "-0.2",
    });
  });

  it("does not invent cost, return, or account totals for incomplete data", async () => {
    reads.rates.clear();
    mockHolding({
      ...holding,
      transactions: [tx("1", "BUY", "1", "10"), tx("2", "EDIT", "1", null)],
    });
    reads.prices.mockResolvedValue([{ symbol: "TEST", price: new Decimal(25), currency: "USD" }]);
    const result = await getCommandPreviews("user1");
    expect(result["holding-h"]).toMatchObject({
      marketValue: "50",
      averageCost: null,
      returnRatio: null,
    });
    expect(result["account-a"]).toMatchObject({ cash: "1.25", total: null, invested: null });
    reads.prices.mockResolvedValue([]);
    expect((await getCommandPreviews("user1"))["holding-h"]).toMatchObject({
      price: null,
      marketValue: null,
      returnRatio: null,
    });
  });
});
