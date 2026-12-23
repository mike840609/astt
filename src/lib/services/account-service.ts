import "server-only";
import { cache } from "react";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { fetchUserAccountsWithHoldings } from "@/lib/services/net-worth-service";
import type { SerializedAccountWithHoldings } from "@/lib/types";

export type AccountPriceMap = Record<
  string,
  { price: number; currency?: string | null; previousClose?: number | null }
>;

/**
 * Cached active-account count. Gates the first paint of the dashboard and
 * the empty states of /history, /projections, /analysis, so it must not
 * cost a live DB roundtrip per view. Every account mutation route
 * revalidates `accounts:${userId}`, which keeps this fresh.
 */
async function countActiveAccountsInner(userId: string): Promise<number> {
  "use cache";
  cacheTag("accounts");
  cacheTag(`accounts:${userId}`);
  cacheLife("hours");
  return prisma.account.count({ where: { userId, isActive: true } });
}

export const countActiveAccounts = cache(countActiveAccountsInner);

export const getAccountDetail = cache(
  async (userId: string, accountId: string): Promise<SerializedAccountWithHoldings | null> => {
    const accounts = await fetchUserAccountsWithHoldings(userId);
    return accounts.find((account) => account.id === accountId) ?? null;
  },
);

const getAccountPriceMapForSymbolKey = cache(
  async (symbolsKey: string): Promise<AccountPriceMap> => {
    const symbols = JSON.parse(symbolsKey) as string[];
    if (symbols.length === 0) return {};

    const cachedPrices = await prisma.priceCache.findMany({
      where: { symbol: { in: symbols } },
      select: { symbol: true, price: true, currency: true, previousClose: true },
    });

    return Object.fromEntries(
      cachedPrices.map((quote) => [
        quote.symbol,
        {
          price: Number(quote.price),
          currency: quote.currency,
          previousClose: quote.previousClose == null ? null : Number(quote.previousClose),
        },
      ]),
    );
  },
);

export function getAccountPriceMap(symbols: string[]): Promise<AccountPriceMap> {
  const stableSymbols = [...new Set(symbols)].sort();
  return getAccountPriceMapForSymbolKey(JSON.stringify(stableSymbols));
}
