import "server-only";
import { prisma } from "@/lib/prisma";
import { log } from "@/lib/logger";
import { taiwanCalendarDay } from "@/lib/app-day";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import { computeDueOccurrences, utcDateOnly } from "@/lib/recurring-schedule";

export {
  advanceRecurringDate,
  computeDueOccurrences,
  firstOccurrenceOnOrAfter,
  utcDateOnly,
} from "@/lib/recurring-schedule";

/**
 * Recurring cash transactions (F6).
 *
 * Rules are materialized into `CashTransaction` rows by the existing daily
 * snapshot cron (`/api/cron/snapshot`) — **no dedicated cron is added**, which
 * keeps the feature compatible with Vercel's Free-plan one-cron limit. The
 * cron calls {@link materializeDueRecurringTransactions} once per run; the
 * catch-up loop posts every occurrence whose date has arrived since the last
 * successful run, so a skipped/failed cron day self-heals on the next run.
 *
 * All date math is in UTC and operates on calendar days only — `@db.Date`
 * columns come back as UTC-midnight `Date`s. `occurrenceDate` preserves that
 * reporting day while `createdAt` records when the balance actually changed.
 */

/**
 * Materializes all due recurring rules into CashTransaction rows and advances
 * each rule's `nextRunDate`. Called by the daily snapshot cron before snapshots
 * are computed, so the day's snapshot reflects the new balances.
 *
 * Per rule, the row inserts, the balance increment, and the `nextRunDate`
 * advance happen in one interactive `$transaction`, so a crash can't leave a
 * balance/ledger mismatch. The `(recurringId, occurrenceDate)` unique index is
 * defense-in-depth against a concurrent double-run; the balance is incremented
 * by the number of rows *actually inserted* (`createMany().count`), so even a
 * partial skip stays consistent. A single failing rule is logged and skipped so
 * it can't abort the rest of the sweep.
 */
export async function materializeDueRecurringTransactions(
  now: Date = new Date(),
  ruleId?: string,
  deadlineAt?: number,
): Promise<{ created: number; rulesProcessed: number }> {
  if (deadlineAt !== undefined && Date.now() >= deadlineAt)
    return { created: 0, rulesProcessed: 0 };
  // Taiwan day, not UTC day: the 21:30 UTC cron IS the next Taipei morning,
  // and snapshot bucketing (app-day.ts) already lives on that calendar.
  const today = taiwanCalendarDay(now);
  const dueRules = await prisma.recurringCashTransaction.findMany({
    where: {
      isActive: true,
      nextRunDate: { lte: today },
      account: { user: { demoWorkspace: null } },
      ...(ruleId ? { id: ruleId } : {}),
    },
    include: { account: { select: { isActive: true } } },
  });

  let created = 0;
  let rulesProcessed = 0;
  for (const rule of dueRules) {
    // Stop between atomic postings. Unvisited rules remain due for retry.
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) break;
    rulesProcessed++;
    const { occurrences, nextRunDate } = computeDueOccurrences(rule, today);
    const endUtc = rule.endDate ? utcDateOnly(rule.endDate) : null;
    const stillActive = !endUtc || nextRunDate.getTime() <= endUtc.getTime();

    // An archived account is closed and hidden (no detail page to pause the
    // rule from), so its due occurrences are skipped, not posted. The schedule
    // still advances: unarchiving resumes at the next date instead of
    // back-filling every period it spent archived.
    if (!rule.account.isActive) log.info("cron.recurring.skip_archived", { ruleId: rule.id });
    // Expired rule that was still flagged active (e.g. endDate < nextRunDate):
    // nothing to post, just advance + deactivate.
    if (occurrences.length === 0 || !rule.account.isActive) {
      await prisma.recurringCashTransaction.updateMany({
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

    const signedUnit =
      rule.type === "WITHDRAWAL" ? new Decimal(rule.amount).negated() : new Decimal(rule.amount);

    try {
      const inserted = await prisma.$transaction(async (tx) => {
        // Reserve this exact rule version before creating any side effects.
        // PATCH and competing cron runs both advance updatedAt, so a stale
        // sweep loses this CAS and exits without posting or overwriting state.
        const reservation = await tx.recurringCashTransaction.updateMany({
          where: {
            id: rule.id,
            isActive: true,
            nextRunDate: rule.nextRunDate,
            updatedAt: rule.updatedAt,
          },
          data: { nextRunDate, isActive: stillActive },
        });
        if (reservation.count === 0) return 0;

        const materializedAt = new Date();
        const res = await tx.cashTransaction.createMany({
          data: occurrences.map((d) => ({
            accountId: rule.accountId,
            type: rule.type,
            amount: rule.amount,
            note: rule.note,
            recurringId: rule.id,
            occurrenceDate: d,
            materializedAt,
            materializedAtEstimated: false,
          })),
          skipDuplicates: true,
        });
        if (res.count > 0) {
          await tx.account.update({
            where: { id: rule.accountId, isActive: true },
            data: { cashBalance: { increment: signedUnit.times(res.count) } },
          });
        }
        return res.count;
      });
      created += inserted;
      log.info("cron.recurring.materialize", {
        ruleId: rule.id,
        accountId: rule.accountId,
        posted: inserted,
      });
    } catch (error) {
      log.error("cron.recurring.materialize_failed", {
        ruleId: rule.id,
        error: String(error),
      });
    }
  }

  return { created, rulesProcessed };
}

/** Lists an account's recurring rules (newest first). */
export function listRecurringForAccount(accountId: string) {
  return prisma.recurringCashTransaction.findMany({
    where: { accountId },
    orderBy: { createdAt: "desc" },
  });
}
