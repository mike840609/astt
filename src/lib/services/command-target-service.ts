import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "@/lib/prisma";

// Shared by the index and the preview. The index projects only names, IDs and
// symbols. Quotes are fetched once for the union of watched and held symbols.
export async function getCommandTargets(userId: string) {
  "use cache";
  cacheTag("stocks", "goals");
  cacheTag(`stocks:${userId}`);
  cacheTag(`goals:${userId}`);
  cacheLife("hours");

  const [stocks, goals] = await Promise.all([
    prisma.stockWatchItem.findMany({
      where: { userId },
      select: { id: true, symbol: true, name: true, currency: true, recordPrice: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }, { symbol: "asc" }],
    }),
    prisma.goal.findMany({
      where: { userId },
      select: {
        id: true,
        name: true,
        scope: true,
        scopeRefId: true,
        targetAmount: true,
        targetCurrency: true,
      },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    }),
  ]);
  return {
    stocks: stocks.map(({ id, symbol, name, currency, recordPrice }) => ({
      id,
      symbol,
      name,
      currency,
      recordPrice: recordPrice.toString(),
    })),
    goals: goals.map(({ id, name, scope, scopeRefId, targetAmount, targetCurrency }) => ({
      id,
      name,
      scope,
      scopeRefId,
      targetCurrency,
      targetAmount: targetAmount.toString(),
    })),
  };
}
