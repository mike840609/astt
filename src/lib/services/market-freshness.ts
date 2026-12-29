import "server-only";
import { fetchUserAccountsWithHoldings } from "@/lib/services/net-worth-service";
import { prisma } from "@/lib/prisma";

export type MarketFreshness = Awaited<ReturnType<typeof getMarketFreshness>>;

// The watchlist has its own indicator. A refresh may update both lists, but
// only quotes for held symbols describe the value of this portfolio.
export async function getMarketFreshness(userId: string, baseCurrency: string) {
  const [prices, rates] = await Promise.all([
    getPortfolioPrices(userId),
    prisma.exchangeRate.aggregate({
      where: { fromCurrency: baseCurrency },
      _max: { updatedAt: true },
    }),
  ]);
  return { ...prices, lastExchangeRateUpdate: rates._max.updatedAt?.toISOString() ?? null };
}

// The layout has already requested the user's active accounts and open
// positions. Reuse that read, but always fetch timestamps: a successful sync
// can advance them without changing prices or invalidating the prices tag.
async function getPortfolioPrices(userId: string) {
  const accounts = await fetchUserAccountsWithHoldings(userId);
  const held = new Set<string>();
  for (const account of accounts) {
    for (const holding of account.holdings) {
      if (holding.assetType !== "OTHER") held.add(holding.symbol);
    }
  }
  const symbols = [...held];
  if (!symbols.length) return { lastPriceUpdate: null, quotes: [], missing: 0 };
  const quotes = await prisma.priceCache.findMany({
    where: { symbol: { in: symbols } },
    select: { symbol: true, updatedAt: true, quotedAt: true, delayMinutes: true },
    orderBy: { updatedAt: "desc" },
  });
  return {
    lastPriceUpdate: quotes[0]?.updatedAt.toISOString() ?? null,
    // The shared client clock can flag a quote that ages past 72h while open.
    quotes: quotes.map(({ symbol, updatedAt, quotedAt, delayMinutes }) => ({
      symbol,
      updatedAt: updatedAt.toISOString(),
      quotedAt: quotedAt?.toISOString() ?? null,
      delayMinutes,
    })),
    missing: symbols.length - quotes.length,
  };
}
