import "server-only";
import { getCachedNetWorthSummary } from "@/lib/services/net-worth-service";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getAllExchangeRates, resolveRate } from "./exchange-rate-service";
import { normalizeSnapshots } from "./history-service";

export interface ProjectionData {
  latestNetWorth: number;
  trailing12mSavings: number;
  /** Last snapshot value per calendar year, sorted ascending. */
  annualSnapshots: { year: number; netWorth: number }[];
  hasData: boolean;
  /** Whether there is an active account; says why there is no data. */
  hasAccounts: boolean;
}

export async function getProjectionData(
  userId: string,
  baseCurrency: string,
): Promise<ProjectionData> {
  "use cache";
  cacheTag("snapshots");
  cacheTag("net-worth");
  cacheTag(`history:${userId}`);
  cacheTag(`accounts:${userId}`);
  cacheTag("exchange-rates");
  // The live start value reads PriceCache (see getCachedNetWorthSummary).
  cacheTag("prices");
  cacheTag(`net-worth:${userId}`);
  cacheLife("hours");

  const [snapshotsRaw, accountsRaw, allRatesMap] = await Promise.all([
    prisma.netWorthSnapshot.findMany({
      where: { userId },
      select: {
        id: true,
        date: true,
        createdAt: true,
        netWorth: true,
        totalAssets: true,
        totalLiabilities: true,
        baseCurrency: true,
        breakdown: true,
        label: true,
        note: true,
      },
      orderBy: { date: "asc" },
    }),
    prisma.account.findMany({
      where: { userId },
      select: { id: true, currency: true, type: true, isActive: true },
    }),
    getAllExchangeRates(),
  ]);

  const hasAccounts = accountsRaw.some((account) => account.isActive);
  const normalized = normalizeSnapshots(snapshotsRaw, allRatesMap, baseCurrency, accountsRaw);

  // Start from the live net worth the dashboard shows ("from $X today"); the
  // stored snapshot can be a day of price moves old (#842). The snapshot stays
  // the fallback if the live summary can't be computed.
  const live = await getCachedNetWorthSummary(userId, baseCurrency).catch(() => null);

  // Before the first nightly snapshot the live value is enough, but there is no
  // fallback for it: an empty account list, or a total that leaves out a currency
  // without a rate, must not become the start of a projection.
  if (normalized.length === 0) {
    const usable = live !== null && !live.unresolvedRatePairs?.length && hasAccounts;
    if (!usable) {
      return {
        latestNetWorth: 0,
        trailing12mSavings: 0,
        annualSnapshots: [],
        hasData: false,
        hasAccounts,
      };
    }
  }
  const latestNetWorth = live?.netWorth ?? normalized[normalized.length - 1].netWorth;

  // Last snapshot per calendar year
  const byYear = new Map<number, number>();
  for (const s of normalized) {
    // Snapshots are stored at UTC-midnight and deduped by their UTC date, so
    // bucket by the UTC year. A local getter would land a Jan-1-UTC snapshot in
    // the prior year on a west-of-UTC server (#514).
    byYear.set(new Date(`${s.date}T00:00:00.000Z`).getUTCFullYear(), s.netWorth);
  }
  const annualSnapshots = Array.from(byYear.entries())
    .sort(([a], [b]) => a - b)
    .map(([year, netWorth]) => ({ year, netWorth }));

  // Trailing 12-month net-worth cash impact. Liability balance changes run in
  // the opposite direction from assets.
  const twelveMonthsAgo = new Date();
  twelveMonthsAgo.setFullYear(twelveMonthsAgo.getFullYear() - 1);

  const accountIds = accountsRaw.map((a) => a.id);
  const accountMetaMap = new Map(
    accountsRaw.map((account) => [account.id, { currency: account.currency, type: account.type }]),
  );

  const transactions = await prisma.cashTransaction.findMany({
    where: {
      accountId: { in: accountIds },
      type: { in: ["DEPOSIT", "WITHDRAWAL"] },
      // Window by the effective date (occurrenceDate ?? createdAt) so backdated
      // or catch-up-materialized flows count in the month they occurred (#498).
      OR: [
        // Future-dated rows (legacy, before #838 bounded the date) are not savings yet.
        { occurrenceDate: { gte: twelveMonthsAgo, lte: new Date() } },
        { occurrenceDate: null, createdAt: { gte: twelveMonthsAgo } },
      ],
    },
    select: { amount: true, type: true, accountId: true },
  });

  let trailing12mSavings = 0;
  for (const tx of transactions) {
    const account = accountMetaMap.get(tx.accountId);
    const currency = account?.currency ?? "USD";
    const rate = resolveRate(allRatesMap, currency, baseCurrency) ?? 1;
    const amount = Number(tx.amount) * rate;
    const balanceDelta = tx.type === "DEPOSIT" ? amount : -amount;
    trailing12mSavings += account?.type === "LIABILITY" ? -balanceDelta : balanceDelta;
  }

  return { latestNetWorth, trailing12mSavings, annualSnapshots, hasData: true, hasAccounts };
}
