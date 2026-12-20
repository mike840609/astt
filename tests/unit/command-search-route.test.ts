import { expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  accounts: vi.fn(),
  stocks: vi.fn(),
  goals: vi.fn(),
}));
vi.mock("@/lib/api-handler", () => ({
  withAuth:
    (handler: (req: Request, ctx: unknown, userId: string) => Promise<Response>) =>
    (req: Request, ctx: unknown) =>
      handler(req, ctx, "user1"),
}));
vi.mock("@/lib/services/net-worth-service", () => ({
  fetchExactAccountsWithHoldings: reads.accounts,
}));
vi.mock("@/lib/services/stock-watch-service", () => ({ getCachedTrackedStocks: reads.stocks }));
vi.mock("@/lib/prisma", () => ({ prisma: { goal: { findMany: reads.goals } } }));

it("scopes search to the signed-in user and omits balances, prices, and quantities", async () => {
  const { GET } = await import("@/app/api/command-search/route");
  const holding = { id: "h", symbol: "AAPL", name: "Apple" };
  const account = { id: "a", name: "Brokerage", currency: "USD" };
  const goal = { id: "g", name: "Retirement" };
  reads.accounts.mockResolvedValue([
    { ...account, cashBalance: "123", holdings: [{ ...holding, quantity: "2" }] },
  ]);
  reads.stocks.mockResolvedValue([{ ...holding, latestPrice: "99", notes: "private" }]);
  reads.goals.mockResolvedValue([goal]);
  const response = await GET(
    new Request("http://unit.test/api/command-search?userId=other"),
    undefined,
  );
  expect(reads.accounts).toHaveBeenCalledWith("user1");
  expect(reads.stocks).toHaveBeenCalledWith("user1");
  expect(reads.goals).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { userId: "user1" },
      select: { id: true, name: true },
    }),
  );
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    data: {
      accounts: [{ ...account, holdings: [holding] }],
      stocks: [holding],
      goals: [goal],
    },
  });
});
