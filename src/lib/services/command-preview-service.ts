import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import { prisma } from "@/lib/prisma";
import { getCommandTargets } from "./command-target-service";
import { fetchExactAccountsWithHoldings } from "./net-worth-service";
import { getAllExchangeRates, resolveRate } from "./exchange-rate-service";
import { isSplitTransaction } from "./balance";

type Transaction = {
  id: string;
  type: "BUY" | "SELL" | "EDIT";
  quantity: Decimal;
  unitPrice: Decimal | null;
  cashDebit: Decimal | null;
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
    if (isSplitTransaction(tx)) {
      // Same cost over more or fewer shares.
      average = average ? average.times(units).div(remaining) : null;
    } else if (delta.gt(0)) {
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
          cashDebit: true,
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

function quoteTime(quote?: { quotedAt: Date | null; updatedAt: Date }) {
  if (!quote) return null;
  return {
    at: (quote.quotedAt ?? quote.updatedAt).toISOString(),
    source: quote.quotedAt ? "quote" : "sync",
  } as const;
}

type Goal = Awaited<ReturnType<typeof getCommandTargets>>["goals"][number];
type Account = Awaited<ReturnType<typeof fetchExactAccountsWithHoldings>>[number];

type GoalBalance = { account: Account; amounts: Map<string, Decimal> | null };

// Keep cash and holdings in their source currencies until we know the goal's
// currency. Going through the account total would convert some quotes twice.
function goalAmount(goal: Goal, balances: GoalBalance[], rates: Map<string, number>) {
  let current = new Decimal(0);
  for (const { account, amounts } of balances) {
    if (goal.scope === "ASSETS_ONLY" && account.type !== "ASSET") continue;
    if (goal.scope === "CATEGORY" && account.category !== goal.scopeRefId) continue;
    if (goal.scope === "ACCOUNT" && account.id !== goal.scopeRefId) continue;
    if (!amounts) return null;
    const subtract = goal.scope === "NET_WORTH" && account.type === "LIABILITY";
    for (const [currency, amount] of amounts) {
      if (amount.isZero()) continue;
      const rate = resolveRate(rates, currency, goal.targetCurrency);
      if (!rate || rate < 0) return null;
      const converted = amount.times(rate);
      current = subtract ? current.minus(converted) : current.plus(converted);
    }
  }
  return current;
}

export type CommandPreview =
  | {
      kind: "stock";
      currency: string;
      price: string | null;
      recordPrice: string;
      recordCurrency: string;
      changeRatio: string | null;
      time: ReturnType<typeof quoteTime>;
    }
  | {
      kind: "goal";
      currency: string;
      current: string | null;
      target: string;
      remaining: string | null;
      progress: string | null;
    }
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
      time: ReturnType<typeof quoteTime>;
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
  cacheTag("accounts", "prices", "exchange-rates", "stocks", "goals");
  cacheTag(`stocks:${userId}`);
  cacheTag(`goals:${userId}`);
  cacheTag(`accounts:${userId}`);
  cacheTag(`prices:${userId}`);
  cacheTag(`exchange-rates:${userId}`);
  cacheLife("minutes");

  const [accounts, costs, rates, { stocks, goals }] = await Promise.all([
    fetchExactAccountsWithHoldings(userId),
    getHoldingCosts(userId),
    getAllExchangeRates(),
    getCommandTargets(userId),
  ]);
  const symbols = new Set(accounts.flatMap((a) => a.holdings.map((h) => h.symbol)));
  for (const stock of stocks) symbols.add(stock.symbol);
  const prices = symbols.size
    ? await prisma.priceCache.findMany({
        where: { symbol: { in: [...symbols] } },
        select: { symbol: true, price: true, currency: true, quotedAt: true, updatedAt: true },
      })
    : [];
  const quotes = new Map(prices.map((p) => [p.symbol, p]));
  const previews: CommandPreviews = {};
  const balances: GoalBalance[] = [];
  for (const account of accounts) {
    let amounts = goals.length
      ? new Map([[account.currency, new Decimal(account.cashBalance)]])
      : null;
    let invested: Decimal | null = new Decimal(0);
    for (const holding of account.holdings) {
      const quote = quotes.get(holding.symbol);
      const currency = quote?.currency || holding.currency || account.currency;
      const costCurrency = holding.currency || currency;
      const multiplier =
        holding.assetType === "OPTION" ? (holding.contractMultiplier ?? 100) : null;
      const marketValue = quote?.price.times(holding.quantity).times(multiplier ?? 1);
      if (!marketValue) amounts = null;
      else if (amounts) amounts.set(currency, marketValue.plus(amounts.get(currency) ?? 0));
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
        time: quoteTime(quote),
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
    if (goals.length) balances.push({ account, amounts });
    previews["account-" + account.id] = {
      kind: "account",
      currency: account.currency,
      count: account.holdings.length,
      cash: account.cashBalance,
      invested: invested?.toString() ?? null,
      total: invested?.plus(account.cashBalance).toString() ?? null,
    };
  }
  for (const stock of stocks) {
    const quote = quotes.get(stock.symbol);
    const recorded = new Decimal(stock.recordPrice);
    // Compare with the user's recorded price only when both prices share a currency.
    const ratio =
      quote && quote.currency === stock.currency && recorded.gt(0)
        ? quote.price.div(recorded).minus(1)
        : null;
    previews["stock-" + stock.id] = {
      kind: "stock",
      currency: quote?.currency || stock.currency,
      price: quote?.price.toString() ?? null,
      recordPrice: stock.recordPrice,
      recordCurrency: stock.currency,
      changeRatio: ratio?.toString() ?? null,
      time: quoteTime(quote),
    };
  }
  for (const goal of goals) {
    const current = goalAmount(goal, balances, rates);
    const target = new Decimal(goal.targetAmount);
    const progress = current && target.gt(0) ? current.div(target).clamp(0, 1) : null;
    previews["goal-" + goal.id] = {
      kind: "goal",
      currency: goal.targetCurrency,
      current: current?.toString() ?? null,
      target: goal.targetAmount,
      remaining: current ? Decimal.max(target.minus(current), 0).toString() : null,
      progress: progress?.toString() ?? null,
    };
  }
  return previews;
}
