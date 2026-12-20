import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import { prisma } from "@/lib/prisma";
import { fetchExactAccountsWithHoldings } from "./net-worth-service";
import { getAllExchangeRates, resolveRate } from "./exchange-rate-service";

type Transaction = {
  id: string;
  type: "BUY" | "SELL" | "EDIT";
  quantity: Decimal;
  unitPrice: Decimal | null;
  occurrenceDate: Date | null;
  createdAt: Date;
};

// A per-unit return needs cost coverage for the entire open position. Preserve
// decimal precision and discard an incomplete cost history on a full exit.
function averageCost(transactions: Transaction[], quantity: Decimal) {
  let units = new Decimal(0);
  let average: Decimal | null = null;
  const ordered = transactions.toSorted(
    (a, b) =>
      (a.occurrenceDate ?? a.createdAt).getTime() - (b.occurrenceDate ?? b.createdAt).getTime() ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  );
  for (const tx of ordered) {
    const delta = tx.type === "SELL" ? tx.quantity.neg() : tx.quantity;
    const remaining = units.plus(delta);
    if (remaining.lte(0)) {
      average = null;
      units = new Decimal(0);
      continue;
    }
    if (delta.gt(0)) {
      average = units.isZero()
        ? tx.unitPrice
        : average && tx.unitPrice
          ? average.times(units).plus(tx.unitPrice.times(delta)).div(remaining)
          : null;
    }
    units = remaining;
  }
  return units.eq(quantity) ? average : null;
}

// A quote or FX refresh also invalidates the accounts tag. Transaction
// history is independent of those updates, so keep it out of that cache.
async function getHoldingCosts(userId: string) {
  "use cache";
  cacheTag("holding-costs");
  cacheTag(`holding-costs:${userId}`);
  cacheLife("hours");
  const holdings = await prisma.holding.findMany({
    where: { account: { userId, isActive: true }, quantity: { gt: 0 } },
    select: {
      id: true,
      quantity: true,
      transactions: {
        select: {
          id: true,
          type: true,
          quantity: true,
          unitPrice: true,
          occurrenceDate: true,
          createdAt: true,
        },
      },
    },
  });
  return Object.fromEntries(
    holdings.map((holding) => [
      holding.id,
      averageCost(holding.transactions, holding.quantity)?.toString() ?? null,
    ]),
  );
}

export type CommandPreview =
  | {
      kind: "account";
      currency: string;
      total: string | null;
      cash: string;
      invested: string | null;
      count: number;
    }
  | {
      kind: "holding";
      currency: string;
      marketValue: string | null;
      price: string | null;
      quantity: string;
      costCurrency: string;
      averageCost: string | null;
      returnRatio: string | null;
      multiplier: number | null;
    };

export type CommandPreviews = Record<string, CommandPreview>;

export async function getCommandPreviews(userId: string): Promise<CommandPreviews> {
  "use cache";
  cacheTag("accounts", "prices", "exchange-rates");
  cacheTag(`accounts:${userId}`);
  cacheTag(`prices:${userId}`);
  cacheTag(`exchange-rates:${userId}`);
  cacheLife("minutes");

  const [accounts, costs, rates] = await Promise.all([
    fetchExactAccountsWithHoldings(userId),
    getHoldingCosts(userId),
    getAllExchangeRates(),
  ]);
  const symbols = [...new Set(accounts.flatMap((a) => a.holdings.map((h) => h.symbol)))];
  const prices = symbols.length
    ? await prisma.priceCache.findMany({
        where: { symbol: { in: symbols } },
        select: { symbol: true, price: true, currency: true },
      })
    : [];
  const quotes = new Map(prices.map((p) => [p.symbol, p]));
  const previews: CommandPreviews = {};
  for (const account of accounts) {
    let invested: Decimal | null = new Decimal(0);
    for (const holding of account.holdings) {
      const quote = quotes.get(holding.symbol);
      const currency = quote?.currency || holding.currency || account.currency;
      const costCurrency = holding.currency || currency;
      const multiplier =
        holding.assetType === "OPTION" ? (holding.contractMultiplier ?? 100) : null;
      const marketValue = quote?.price.times(holding.quantity).times(multiplier ?? 1);
      const rate = resolveRate(rates, currency, account.currency);
      // Never show a partial sum as the account total when a quote or FX rate is missing.
      if (invested && marketValue && rate) invested = invested.plus(marketValue.times(rate));
      else invested = null;
      const average = costs[holding.id] ?? null;
      const cost = average === null ? null : new Decimal(average);
      const costRate = resolveRate(rates, costCurrency, currency);
      const returnRatio =
        quote && cost?.gt(0) && costRate ? quote.price.div(cost.times(costRate)).minus(1) : null;
      previews["holding-" + holding.id] = {
        kind: "holding",
        currency,
        costCurrency,
        multiplier,
        quantity: holding.quantity,
        marketValue: marketValue?.toString() ?? null,
        price: quote?.price.toString() ?? null,
        averageCost: average,
        returnRatio: returnRatio?.toString() ?? null,
      };
    }
    previews["account-" + account.id] = {
      kind: "account",
      currency: account.currency,
      count: account.holdings.length,
      cash: account.cashBalance,
      invested: invested?.toString() ?? null,
      total: invested?.plus(account.cashBalance).toString() ?? null,
    };
  }
  return previews;
}
