import { withAuth } from "@/lib/api-handler";
import { ok } from "@/lib/api-responses";
import type { PortfolioIndex } from "@/lib/command-search";
import { prisma } from "@/lib/prisma";
import { fetchExactAccountsWithHoldings } from "@/lib/services/net-worth-service";
import { getCachedTrackedStocks } from "@/lib/services/stock-watch-service";

export const GET = withAuth(
  async (_request, _ctx, userId) => {
    const [accounts, stocks, goals] = await Promise.all([
      fetchExactAccountsWithHoldings(userId),
      getCachedTrackedStocks(userId),
      prisma.goal.findMany({
        where: { userId },
        select: { id: true, name: true },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
      }),
    ]);
    return ok<PortfolioIndex>(
      {
        accounts: accounts.map(({ id, name, currency, holdings }) => ({
          id,
          name,
          currency,
          holdings: holdings.map(({ id, name, symbol }) => ({ id, name, symbol })),
        })),
        stocks: stocks.map(({ id, name, symbol }) => ({ id, name, symbol })),
        goals,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  },
  { demo: "allow" },
);
