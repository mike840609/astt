import "server-only";
import { revalidateTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { log } from "@/lib/logger";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import { computeDueOccurrences, utcDateOnly } from "./recurring-cash-service";
import { taiwanCalendarDay } from "@/lib/app-day";
import { getFreshExchangeRates, resolveRate } from "./exchange-rate-service";
import { fetchStockPrices, fetchCryptoPrices } from "./price-service";
import { quoteForStorage } from "./stored-price";
import { DCA_PRICE_MAX_AGE_MS } from "@/lib/refresh-policy";

class HoldingCurrencyMismatchError extends Error {
  constructor(readonly holdingCurrency: string) {
    super("Holding currency changed before recurring investment materialization");
    this.name = "HoldingCurrencyMismatchError";
  }
}

/**
 * Recurring investments (F6 — dollar-cost averaging).
 *
 * A rule invests a fixed `amount` (in the account's currency) into `symbol`
 * every period. The same daily snapshot cron materializes due rules — **no new
 * cron** — by converting the amount to shares at the run-time price, posting a
 * BUY `HoldingTransaction`, incrementing the holding quantity, and debiting the
 * account's cash balance. The catch-up loop + `(recurringId, occurrenceDate)`
 * unique index mirror the cash-recurring design (see `recurring-cash-service`).
 *
 * Known limitation: catch-up occurrences for missed cron days are priced at the
 * *current* price, not the historical price of each occurrence day. Under
 * normal daily operation each occurrence is same-day, so this only affects
 * recovery after a cron outage.
 *
 * Price and FX are read DIRECTLY from the DB here (not via a cached reader such
 * as `getAllExchangeRates`): the cron writes fresh
 * prices/rates just before this runs but only revalidates the `prices` /
 * `exchange-rates` cache tags afterward, so the cached readers would return
 * pre-refresh values and the buys would use stale price/FX. The FX half of that
 * direct read lives in `exchange-rate-service.getFreshExchangeRates` — the
 * snapshot cron path needs the same map (#640).
 */

type InvestmentSymbol = { symbol: string; assetType: string };
type InvestmentPrice = { price: number; currency: string };

// Keep the provider fallback separate for stocks and crypto. Never reuse a
// stale quote to mint shares when the main refresh only partially succeeded.
async function loadPrices(rules: InvestmentSymbol[], now: Date, deadlineAt?: number) {
  const stocks = new Set<string>();
  const crypto = new Set<string>();
  for (const rule of rules) {
    (rule.assetType === "CRYPTO" ? crypto : stocks).add(rule.symbol);
  }
  const symbols = [...new Set([...stocks, ...crypto])];
  const fresh = new Map<string, InvestmentPrice>();
  if (symbols.length) {
    const cached = await prisma.priceCache.findMany({
      where: { symbol: { in: symbols } },
      select: { symbol: true, price: true, currency: true, updatedAt: true },
    });
    for (const { symbol, price, currency, updatedAt } of cached) {
      const value = Number(price);
      if (!Number.isFinite(value) || value <= 0) continue;
      const ageMs = now.getTime() - updatedAt.getTime();
      if (ageMs > DCA_PRICE_MAX_AGE_MS) {
        log.warn("cron.investment.stale_price", { symbol, ageMs });
        continue;
      }
      fresh.set(symbol, { price: value, currency });
      stocks.delete(symbol);
      crypto.delete(symbol);
    }
  }

  // Each provider already batches symbols and enforces its own time budget.
  // A missing quote or failed write keeps only the affected rules due for retry.
  async function fetchMissing(missing: Set<string>, fetchPrices: typeof fetchStockPrices) {
    const prices = new Map<string, InvestmentPrice>();
    if (!missing.size || (deadlineAt !== undefined && Date.now() >= deadlineAt)) return prices;
    const quotes = await fetchPrices([...missing], undefined, { deadlineAt }).catch(
      (error: unknown) => {
        log.error("cron.investment.price_failed", { count: missing.size, error: String(error) });
        return null;
      },
    );
    if (!quotes) return prices;
    for (const symbol of missing) {
      if (deadlineAt !== undefined && Date.now() >= deadlineAt) break;
      const quote = quotes.get(symbol);
      if (!quote) continue;
      const data = quoteForStorage(quote);
      if (!data) continue;
      try {
        await prisma.priceCache.upsert({
          where: { symbol },
          update: { ...data, updatedAt: new Date() },
          create: { symbol, ...data },
        });
        prices.set(symbol, data);
      } catch (error) {
        log.error("cron.investment.price_failed", { symbol, error: String(error) });
      }
    }
    return prices;
  }

  // Resolve fallbacks only after processing the rules that need no network.
  async function loadMissing() {
    const [stockPrices, cryptoPrices] = await Promise.all([
      fetchMissing(stocks, fetchStockPrices),
      fetchMissing(crypto, fetchCryptoPrices),
    ]);
    // The quote writes commit independently of the purchases. A deadline or
    // an account edit can still stop every trade after prices have changed.
    if (stockPrices.size || cryptoPrices.size) {
      try {
        revalidateTag("prices", "max");
      } catch (error) {
        log.error("cron.investment.revalidate_failed", { error: String(error) });
      }
    }
    return ({ symbol, assetType }: InvestmentSymbol) =>
      (assetType === "CRYPTO" ? cryptoPrices : stockPrices).get(symbol);
  }
  return { fresh, loadMissing };
}

/**
 * Materializes all due recurring investment rules. For each due rule: posts a
 * BUY for the shares bought with `amount` of cash, increments the holding (auto-
 * creating it if needed), and debits the account's cash — all in one atomic
 * `$transaction`. Balance/quantity are scaled by the number of rows actually
 * inserted (`createMany().count`) so an idempotent skip can't double-apply.
 *
 * Every posted row carries `materializedAt` (durable generation provenance) and
 * `cashDebit` (the exact cash it consumed, in the account's currency) so a later
 * delete or resize can reverse the original amount rather than approximate it.
 */
export async function materializeDueInvestments(
  now: Date = new Date(),
  ruleId?: string,
  cron?: { rates: Map<string, number>; deadlineAt: number },
): Promise<{ created: number; rulesProcessed: number }> {
  if (cron && Date.now() >= cron.deadlineAt) return { created: 0, rulesProcessed: 0 };
  // Taiwan day, not UTC day — same cutoff as the cash sweep (see app-day.ts).
  const today = taiwanCalendarDay(now);
  const dueRules = await prisma.recurringInvestment.findMany({
    where: {
      isActive: true,
      nextRunDate: { lte: today },
      account: { user: { demoWorkspace: null } },
      ...(ruleId ? { id: ruleId } : {}),
    },
    include: { account: { select: { currency: true, isActive: true } } },
  });
  if (dueRules.length === 0) return { created: 0, rulesProcessed: 0 };

  const schedules = dueRules.map((rule) => ({ rule, ...computeDueOccurrences(rule, today) }));
  const purchases = schedules.filter(
    ({ rule, occurrences }) => rule.account.isActive && occurrences.length > 0,
  );
  const rateMap =
    cron?.rates ?? (purchases.length ? await getFreshExchangeRates() : new Map<string, number>());
  const { fresh, loadMissing } = await loadPrices(
    purchases.map(({ rule }) => rule),
    now,
    cron?.deadlineAt,
  );
  // Healthy rules must not miss a run while an unrelated ticker times out.
  const ready: typeof schedules = [];
  const waiting: typeof schedules = [];
  for (const schedule of schedules) {
    const { rule, occurrences } = schedule;
    if (!rule.account.isActive || !occurrences.length || fresh.has(rule.symbol))
      ready.push(schedule);
    else waiting.push(schedule);
  }
  let fallback: Awaited<ReturnType<typeof loadMissing>> | undefined;
  let created = 0;
  let rulesProcessed = 0;

  for (const { rule, occurrences, nextRunDate } of [...ready, ...waiting]) {
    if (cron && Date.now() >= cron.deadlineAt) break;
    rulesProcessed++;
    const endUtc = rule.endDate ? utcDateOnly(rule.endDate) : null;
    const stillActive = !endUtc || nextRunDate.getTime() <= endUtc.getTime();

    // An archived account is closed and hidden (no detail page to pause the
    // rule from), so its due occurrences are skipped, not posted. The schedule
    // still advances: unarchiving resumes at the next date instead of
    // back-filling every period it spent archived.
    if (!rule.account.isActive) log.info("cron.investment.skip_archived", { ruleId: rule.id });
    if (occurrences.length === 0 || !rule.account.isActive) {
      await prisma.recurringInvestment.updateMany({
        where: {
          id: rule.id,
          isActive: true,
          nextRunDate: rule.nextRunDate,
          updatedAt: rule.updatedAt,
        },
        data: { nextRunDate, isActive: stillActive },
      });
      continue;
    }

    let priced = fresh.get(rule.symbol);
    if (!priced) {
      fallback ??= await loadMissing();
      if (cron && Date.now() >= cron.deadlineAt) break;
      priced = fallback(rule);
    }
    if (!priced) {
      // No usable price — leave nextRunDate untouched so it retries next run
      // rather than silently posting nothing and advancing past the occurrence.
      log.warn("cron.investment.skip_no_price", { ruleId: rule.id, symbol: rule.symbol });
      continue;
    }

    // amount is in account currency; convert to the price's currency for shares.
    const accountCurrency = rule.account.currency;
    const fxRate = resolveRate(rateMap, accountCurrency, priced.currency);
    if (fxRate === undefined) {
      // Cross-currency rate is genuinely unresolvable (same-currency returns 1).
      // Skip rather than silently assume 1, which would mint a wildly wrong
      // share count and debit cash for a position that's off by the FX factor.
      // nextRunDate is left untouched so it retries once the rate is warmed.
      log.warn("cron.investment.skip_no_rate", {
        ruleId: rule.id,
        from: accountCurrency,
        to: priced.currency,
      });
      continue;
    }
    const amountInPriceCcy = new Decimal(rule.amount).times(fxRate);
    // Each trade is stored separately at eight decimal places. Sum those
    // rounded quantities so catch-up buys and their eventual reversals agree.
    const sharesPerOccurrence = amountInPriceCcy
      .div(priced.price)
      .toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
    if (!sharesPerOccurrence.isFinite() || !sharesPerOccurrence.gt(0)) {
      log.warn("cron.investment.skip_invalid_quantity", { ruleId: rule.id });
      continue;
    }

    try {
      const inserted = await prisma.$transaction(async (tx) => {
        // Reserve this exact rule version before creating a holding or any
        // financial rows. If PATCH changed any mutable field while price/FX
        // resolution was in flight, updatedAt makes this CAS lose cleanly.
        const reservation = await tx.recurringInvestment.updateMany({
          where: {
            id: rule.id,
            isActive: true,
            nextRunDate: rule.nextRunDate,
            updatedAt: rule.updatedAt,
          },
          data: { nextRunDate, isActive: stillActive },
        });
        if (reservation.count === 0) return 0;

        // Ensure the target holding exists (auto-create on first run).
        const holding = await tx.holding.upsert({
          where: { accountId_symbol: { accountId: rule.accountId, symbol: rule.symbol } },
          update: {},
          create: {
            accountId: rule.accountId,
            symbol: rule.symbol,
            name: rule.name,
            assetType: rule.assetType,
            currency: priced.currency,
            quantity: 0,
          },
          select: { id: true, currency: true },
        });

        // Check the actual holding inside the transaction. A mismatch rolls
        // back the reservation as well, including after a concurrent edit.
        if (holding.currency !== priced.currency) {
          throw new HoldingCurrencyMismatchError(holding.currency);
        }

        const res = await tx.holdingTransaction.createMany({
          data: occurrences.map((d) => ({
            holdingId: holding.id,
            type: "BUY" as const,
            quantity: sharesPerOccurrence,
            unitPrice: priced.price,
            note: rule.note,
            recurringId: rule.id,
            occurrenceDate: d,
            createdAt: d,
            // Durable provenance (recurringId is SetNull, this is not) plus the
            // exact cash this row removes from the account, in the account's
            // currency: the debit below is `rule.amount` per inserted row. A
            // later delete/resize reverses this stored number instead of
            // recomputing quantity x unitPrice at whatever FX rate applies then.
            materializedAt: now,
            cashDebit: new Decimal(rule.amount),
          })),
          skipDuplicates: true,
        });

        if (res.count > 0) {
          await tx.holding.update({
            where: { id: holding.id },
            data: { quantity: { increment: sharesPerOccurrence.times(res.count) } },
          });
          // Debit the cash that funded the buys, in the account's currency.
          await tx.account.update({
            // Pricing may have waited for other rules. A concurrent archive
            // or currency change must roll back this entire transaction.
            where: { id: rule.accountId, isActive: true, currency: accountCurrency },
            data: { cashBalance: { decrement: new Decimal(rule.amount).times(res.count) } },
          });
        }

        return res.count;
      });
      created += inserted;
      log.info("cron.investment.materialize", {
        ruleId: rule.id,
        symbol: rule.symbol,
        posted: inserted,
      });
    } catch (error) {
      if (error instanceof HoldingCurrencyMismatchError) {
        log.warn("cron.investment.currency_mismatch", {
          ruleId: rule.id,
          symbol: rule.symbol,
          holdingCurrency: error.holdingCurrency,
          priceCurrency: priced.currency,
        });
      } else {
        log.error("cron.investment.materialize_failed", { ruleId: rule.id, error: String(error) });
      }
    }
  }

  return { created, rulesProcessed };
}

/** Lists an account's recurring investment rules (newest first). */
export function listInvestmentsForAccount(accountId: string) {
  return prisma.recurringInvestment.findMany({
    where: { accountId },
    orderBy: { createdAt: "desc" },
  });
}
