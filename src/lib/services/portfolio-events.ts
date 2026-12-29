import "server-only";
import { cacheLife } from "next/cache";
import { prisma } from "@/lib/prisma";
import { chunk } from "@/lib/batch";
import { addCalendarDays, formatDateOnly } from "@/lib/calendar-date";
import { taiwanCalendarDay } from "@/lib/app-day";
import {
  isUsEquityExchange,
  mapEarningsCallToTaiwanDay,
  mapEarningsTimestampToTaiwanDay,
  type EarningsSession,
} from "@/lib/calendar-earnings";
import { getYahooClient } from "@/lib/services/yahoo-client";
import { quoteWithTimeout } from "@/lib/services/yahoo-quote";

export type PortfolioEvent = { symbol: string; date: string } & (
  | { kind: "earnings"; session: EarningsSession; isEstimate: boolean }
  | { kind: "dividend" }
);

// Only cache public market data. Read membership afresh so a sale or a change
// to the watchlist takes effect even while the quote cache is warm.
async function getMarketEvents(symbols: string[]): Promise<PortfolioEvent[]> {
  "use cache";
  cacheLife("hours");
  const yahoo = await getYahooClient();
  const quotes = await quoteWithTimeout(yahoo, symbols, 5_000);
  const events: PortfolioEvent[] = [];
  for (const quote of quotes) {
    const { symbol, dividendDate, earningsCallTimestampStart, earningsTimestamp } = quote;
    if (!symbol || !symbols.includes(symbol)) continue;
    // Yahoo's dividendDate is the issuer's payment date, not the ex-date
    // or confirmation that a broker has actually credited the account.
    if (dividendDate) events.push({ kind: "dividend", symbol, date: formatDateOnly(dividendDate) });
    if (!isUsEquityExchange(quote.exchange) || (!earningsCallTimestampStart && !earningsTimestamp))
      continue;
    const timing = earningsCallTimestampStart
      ? mapEarningsCallToTaiwanDay(earningsCallTimestampStart)
      : mapEarningsTimestampToTaiwanDay(earningsTimestamp!);
    events.push({
      kind: "earnings",
      symbol,
      ...timing,
      isEstimate: quote.isEarningsDateEstimate ?? false,
    });
  }
  return events;
}

export async function getPortfolioEvents(
  userId: string,
  now = new Date(),
): Promise<PortfolioEvent[]> {
  const from = formatDateOnly(taiwanCalendarDay(now));
  const to = addCalendarDays(from, 29);
  const [holdings, stocks] = await Promise.all([
    prisma.holding.findMany({
      where: {
        account: { userId, isActive: true, type: "ASSET" },
        quantity: { gt: 0 },
        assetType: { in: ["STOCK", "ETF"] },
      },
      select: { symbol: true },
    }),
    prisma.stockWatchItem.findMany({ where: { userId }, select: { symbol: true } }),
  ]);
  const symbols = [
    ...new Set([...holdings, ...stocks].map(({ symbol }) => symbol.trim().toUpperCase())),
  ].sort();
  const events: PortfolioEvent[] = [];
  // Overlap two quote batches at a time. A failed wave must stop the next
  // requests and surface the same unavailable response as a single batch.
  const batches = chunk(symbols, 50);
  for (const wave of chunk(batches, 2)) {
    const results = await Promise.all(wave.map((batch) => getMarketEvents(batch)));
    for (const result of results) {
      events.push(...result.filter(({ date }) => date >= from && date <= to));
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
}
