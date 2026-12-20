import { withAuth } from "@/lib/api-handler";
import { ok } from "@/lib/api-responses";
import type { PortfolioIndex } from "@/lib/command-search";
import { getCommandTargets } from "@/lib/services/command-target-service";
import { fetchExactAccountsWithHoldings } from "@/lib/services/net-worth-service";

export const GET = withAuth(
  async (_request, _ctx, userId) => {
    const [accounts, { stocks, goals }] = await Promise.all([
      fetchExactAccountsWithHoldings(userId),
      getCommandTargets(userId),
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
        goals: goals.map(({ id, name }) => ({ id, name })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  },
  { demo: "allow" },
);
