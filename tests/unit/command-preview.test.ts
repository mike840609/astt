import { beforeEach, describe, expect, it, vi } from "vitest";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";

const reads = vi.hoisted(() => ({
  accounts: vi.fn(),
  stocks: vi.fn(),
  goals: vi.fn(),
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
    stockWatchItem: { findMany: reads.stocks },
    goal: { findMany: reads.goals },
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
const updatedAt = new Date("2026-05-06T02:00:00Z");
const account = {
  id: "a",
  type: "ASSET",
  category: "BANK",
  cashBalance: new Decimal("1.25"),
  currency: "TWD",
};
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
  beforeEach(() => {
    reads.rates.clear();
    reads.stocks.mockResolvedValue([]);
    reads.goals.mockResolvedValue([]);
    reads.accounts.mockResolvedValue([]);
    reads.holdings.mockResolvedValue([]);
    reads.prices.mockResolvedValue([]);
  });

  it("shares a quote across watchlist and holdings and prefers provider time", async () => {
    const quotedAt = new Date("2026-05-06T01:45:00Z");
    const time = { at: quotedAt.toISOString(), source: "quote" };
    mockHolding({ ...holding, transactions: [] });
    reads.stocks.mockResolvedValue([
      { id: "s", symbol: "TEST", currency: "USD", recordPrice: new Decimal("20.50") },
    ]);
    reads.prices.mockResolvedValue([
      { symbol: "TEST", currency: "USD", price: new Decimal("16.4"), updatedAt, quotedAt },
    ]);
    const previews = await getCommandPreviews("user1");
    expect(reads.prices).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { symbol: { in: ["TEST"] } } }),
    );
    expect(previews["holding-h"]).toMatchObject({ time });
    expect(previews["stock-s"]).toEqual({
      kind: "stock",
      currency: "USD",
      price: "16.4",
      recordCurrency: "USD",
      recordPrice: "20.5",
      changeRatio: "-0.2",
      time,
    });
  });

  it("suppresses misleading changes for missing quotes, zero costs and different currencies", async () => {
    reads.stocks.mockResolvedValue(
      ["NOQUOTE", "ZERO", "FX"].map((symbol) => ({
        id: symbol,
        symbol,
        currency: "USD",
        recordPrice: new Decimal(symbol === "ZERO" ? 0 : 100),
      })),
    );
    reads.prices.mockResolvedValue([
      { symbol: "ZERO", price: new Decimal(120), currency: "USD", updatedAt },
      { symbol: "FX", price: new Decimal(300), currency: "TWD", updatedAt },
    ]);
    const result = await getCommandPreviews("user1");
    expect(result["stock-NOQUOTE"]).toMatchObject({ price: null, time: null, changeRatio: null });
    expect(result["stock-ZERO"]).toMatchObject({ changeRatio: null });
    expect(result["stock-FX"]).toMatchObject({
      currency: "TWD",
      recordCurrency: "USD",
      changeRatio: null,
    });
  });

  it("values all four goal scopes in target currency and caps completed goals", async () => {
    reads.rates.set("USD_TWD", 32);
    reads.accounts.mockResolvedValue([
      { ...account, cashBalance: new Decimal("3200"), holdings: [] },
      {
        ...account,
        id: "b",
        type: "LIABILITY",
        category: "LOAN",
        cashBalance: new Decimal(25),
        currency: "USD",
        holdings: [],
      },
    ]);
    const goal = { scope: "NET_WORTH", targetAmount: new Decimal(150), targetCurrency: "USD" };
    reads.goals.mockResolvedValue([
      { ...goal, id: "nw" },
      { ...goal, id: "assets", scope: "ASSETS_ONLY", targetAmount: new Decimal(90) },
      { ...goal, id: "account", scope: "ACCOUNT", scopeRefId: "b" },
      { ...goal, id: "category", scope: "CATEGORY", scopeRefId: "BANK" },
      { ...goal, id: "debt-category", scope: "CATEGORY", scopeRefId: "LOAN" },
    ]);
    const result = await getCommandPreviews("user1");
    expect(result["goal-nw"]).toEqual({
      kind: "goal",
      current: "75",
      currency: "USD",
      target: "150",
      progress: "0.5",
      remaining: "75",
    });
    expect(result["goal-assets"]).toMatchObject({ current: "100", remaining: "0", progress: "1" });
    // A goal that points at a debt never makes progress.
    const debt = { current: "-25", progress: "0", remaining: "175" };
    expect(result["goal-account"]).toMatchObject(debt);
    expect(result["goal-debt-category"]).toMatchObject(debt);
    expect(result["goal-category"]).toMatchObject({ current: "100", remaining: "50" });
  });

  it("converts quotes directly to the goal currency and floors negative progress", async () => {
    reads.accounts.mockResolvedValue([
      { ...account, cashBalance: new Decimal(0), holdings: [holding] },
      {
        ...account,
        id: "debt",
        currency: "USD",
        type: "LIABILITY",
        cashBalance: new Decimal(70),
        holdings: [],
      },
    ]);
    reads.prices.mockResolvedValue([
      { symbol: "TEST", currency: "USD", price: new Decimal(30), updatedAt },
    ]);
    const goal = { targetCurrency: "USD", targetAmount: new Decimal(100) };
    reads.goals.mockResolvedValue([
      { ...goal, id: "a", scope: "ASSETS_ONLY" },
      { ...goal, id: "n", scope: "NET_WORTH" },
    ]);
    const result = await getCommandPreviews("user1");
    expect(result["account-a"]).toMatchObject({ total: null });
    expect(result["goal-a"]).toMatchObject({ current: "60", progress: "0.6", remaining: "40" });
    expect(result["goal-n"]).toMatchObject({ current: "-10", progress: "0", remaining: "110" });
  });

  it("does not show partial goal progress if a relevant rate or quote is missing", async () => {
    const goal = {
      id: "g",
      scope: "NET_WORTH",
      targetAmount: new Decimal(300),
      targetCurrency: "USD",
    };
    reads.goals.mockResolvedValue([goal]);
    reads.accounts.mockResolvedValue([{ ...account, holdings: [] }]);
    const unknown = { current: null, progress: null, remaining: null, target: "300" };
    expect((await getCommandPreviews("user1"))["goal-g"]).toMatchObject(unknown);
    reads.rates.set("USD_TWD", 32);
    mockHolding({ ...holding, transactions: [] });
    expect((await getCommandPreviews("user1"))["goal-g"]).toMatchObject(unknown);
  });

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
    reads.prices.mockResolvedValue([
      { updatedAt, quotedAt: null, symbol: "TEST", price: new Decimal(30), currency: "USD" },
    ]);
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
          time: { source: "sync", at: updatedAt.toISOString() },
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
    reads.prices.mockResolvedValue([
      { updatedAt, quotedAt: null, symbol: "TEST", price: new Decimal(2), currency: "USD" },
    ]);
    const result = await getCommandPreviews("user1");
    expect(result["holding-h"]).toMatchObject({
      quantity,
      marketValue: "246913578.24691356",
      averageCost: "1",
    });
  });

  it("divides the average cost after a stock split", async () => {
    const split = { ...tx("2", "EDIT", "6", null), cashDebit: new Decimal(0) };
    mockHolding({
      ...holding,
      quantity: new Decimal(8),
      transactions: [tx("1", "BUY", "2", "400"), split],
    });
    reads.prices.mockResolvedValue([
      { updatedAt, quotedAt: null, symbol: "TEST", price: new Decimal(100), currency: "USD" },
    ]);
    const result = await getCommandPreviews("user1");
    expect(result["holding-h"]).toMatchObject({ averageCost: "100", returnRatio: "0" });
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
    reads.prices.mockResolvedValue([
      { updatedAt, quotedAt: null, symbol: "TEST", price: new Decimal(8), currency: "USD" },
    ]);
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
    reads.prices.mockResolvedValue([
      { updatedAt, quotedAt: null, symbol: "TEST", price: new Decimal(25), currency: "USD" },
    ]);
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
