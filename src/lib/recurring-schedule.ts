import type { RecurringFrequency } from "@/generated/prisma/client";

/**
 * Schedule math for recurring rules. Shared by the server, which posts the
 * occurrences, and the rule forms, which say beforehand how many there are.
 */

/** An earlier start date is a typing error, and would post every period since. */
export const EARLIEST_RECURRING_START = "1970-01-01";

/** Floors a Date to UTC midnight (calendar-day granularity). */
export function utcDateOnly(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function addUtcDays(d: Date, days: number): Date {
  const next = utcDateOnly(d);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function daysInUtcMonth(year: number, monthIndex: number): number {
  // Day 0 of the next month is the last day of `monthIndex`.
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * Adds whole months while anchoring to `anchorDay` (the rule's start day-of-
 * month), clamping to the target month's length. Anchoring to the start day —
 * rather than repeatedly clamping the running cursor — prevents drift, so a
 * rule starting Jan 31 fires Feb 28 → Mar 31 (not Mar 28).
 */
function addMonthsAnchored(d: Date, months: number, anchorDay: number): Date {
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const monthIndex = total % 12;
  const day = Math.min(anchorDay, daysInUtcMonth(year, monthIndex));
  return new Date(Date.UTC(year, monthIndex, day));
}

/** Returns the next occurrence date after `current` for the given frequency. */
export function advanceRecurringDate(
  current: Date,
  frequency: RecurringFrequency,
  anchorDay: number,
): Date {
  switch (frequency) {
    case "WEEKLY":
      return addUtcDays(current, 7);
    case "BIWEEKLY":
      return addUtcDays(current, 14);
    case "MONTHLY":
      return addMonthsAnchored(current, 1, anchorDay);
    case "QUARTERLY":
      return addMonthsAnchored(current, 3, anchorDay);
    case "ANNUAL":
      return addMonthsAnchored(current, 12, anchorDay);
  }
}

/**
 * First scheduled occurrence on/after `from`, walking the schedule from
 * `startDate` (anchored to its day-of-month). Used by the PATCH routes so a
 * startDate edit re-anchors the schedule WITHOUT replaying missed history —
 * only rule *creation* backfills past occurrences, unless the user declines.
 */
export function firstOccurrenceOnOrAfter(
  startDate: Date,
  frequency: RecurringFrequency,
  from: Date,
): Date {
  const anchorDay = utcDateOnly(startDate).getUTCDate();
  const target = utcDateOnly(from);
  let cursor = utcDateOnly(startDate);
  while (cursor.getTime() < target.getTime()) {
    cursor = advanceRecurringDate(cursor, frequency, anchorDay);
  }
  return cursor;
}

/**
 * Computes every occurrence due on or before `today` (catch-up), starting from
 * `nextRunDate`, bounded by `endDate`. Returns the occurrences plus the new
 * `nextRunDate` (the first date beyond what was produced) to persist back.
 *
 * `maxOccurrences` is a safety bound against a pathological backlog (e.g. a
 * weekly rule backdated years) blowing up a single cron run; the remainder is
 * picked up on subsequent runs since `nextRunDate` advances each time.
 */
export function computeDueOccurrences(
  rule: {
    nextRunDate: Date;
    startDate: Date;
    endDate: Date | null;
    frequency: RecurringFrequency;
  },
  today: Date,
  maxOccurrences = 1000,
): { occurrences: Date[]; nextRunDate: Date } {
  const anchorDay = utcDateOnly(rule.startDate).getUTCDate();
  const end = rule.endDate ? utcDateOnly(rule.endDate) : null;
  const todayUtc = utcDateOnly(today);
  let cursor = utcDateOnly(rule.nextRunDate);
  const occurrences: Date[] = [];

  while (
    cursor.getTime() <= todayUtc.getTime() &&
    (!end || cursor.getTime() <= end.getTime()) &&
    occurrences.length < maxOccurrences
  ) {
    occurrences.push(cursor);
    cursor = advanceRecurringDate(cursor, rule.frequency, anchorDay);
  }

  return { occurrences, nextRunDate: cursor };
}

/**
 * What creating a rule would post straight away when its start date is before
 * `today`, or null when nothing is past. `count` includes an occurrence due
 * today. `next` is the first occurrence that is not past, which may be today;
 * null when the rule ends before it.
 */
export function backfillPlan(
  rule: { startDate: string; endDate: string; frequency: RecurringFrequency },
  today: Date,
): { count: number; next: string | null } | null {
  const startDate = new Date(`${rule.startDate}T00:00:00.000Z`);
  const endDate = rule.endDate ? new Date(`${rule.endDate}T00:00:00.000Z`) : null;
  if (Number.isNaN(startDate.getTime()) || startDate >= today) return null;
  // One run posts at most 1000; the daily run posts the rest, so count them all.
  const { occurrences } = computeDueOccurrences(
    { nextRunDate: startDate, startDate, endDate, frequency: rule.frequency },
    today,
    Infinity,
  );
  if (occurrences.length === 0) return null;
  const next = firstOccurrenceOnOrAfter(startDate, rule.frequency, today);
  return {
    count: occurrences.length,
    next: endDate && next > endDate ? null : next.toISOString().slice(0, 10),
  };
}
