// Effective-date helpers for the account transaction ledger (#500).
//
// Cash transactions may carry an `occurrenceDate` — the calendar day the cash
// flow actually happened, stored as UTC midnight (`@db.Date`). Everywhere the
// ledger is displayed or ordered, the effective date is
// `occurrenceDate ?? createdAt` (the same fallback the analysis pipeline uses
// since PR #499), so a backdated entry shows up on its real date.

interface TransactionDateFields {
  id: string;
  createdAt: string;
  occurrenceDate?: string | null;
}

/** Effective instant (ms since epoch) used to order ledger rows. */
export function effectiveTransactionTime(tx: TransactionDateFields): number {
  return new Date(tx.occurrenceDate ?? tx.createdAt).getTime();
}

/**
 * Newest-first comparator: effective date, then createdAt, then id — the same
 * tie-break direction as the server's `ORDER BY "createdAt" DESC, id DESC`.
 */
export function compareTransactionsDesc(
  a: TransactionDateFields,
  b: TransactionDateFields,
): number {
  const byEffective = effectiveTransactionTime(b) - effectiveTransactionTime(a);
  if (byEffective !== 0) return byEffective;
  const byCreated = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  if (byCreated !== 0) return byCreated;
  return b.id.localeCompare(a.id);
}

// A date-only occurrence is stored at UTC midnight. Ordinary entries belong to
// the user's local day. Use UTC midnight as a common key for both, including
// on daylight saving boundaries, and format each displayed day only once.
function ledgerDay(tx: TransactionDateFields) {
  if (tx.occurrenceDate) return Date.parse(tx.occurrenceDate);
  const local = new Date(tx.createdAt);
  return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate());
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function formatDay(day: number, locale?: string) {
  const key = locale ?? "";
  let formatter = dayFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    dayFormatters.set(key, formatter);
  }
  return formatter.format(day);
}

export function formatTransactionDateKey(tx: TransactionDateFields, locale?: string): string {
  return formatDay(ledgerDay(tx), locale);
}

// A UTC-midnight entry can sort between two entries on a different local day.
// Bucket all loaded pages first, then retain the ledger's tie-breaks within a day.
export function groupTransactionsByDate<T extends TransactionDateFields>(
  transactions: readonly T[],
  locale: string,
) {
  if (!transactions.length) return [];
  const groups = new Map<number, T[]>();
  for (const tx of transactions) {
    const day = ledgerDay(tx);
    const items = groups.get(day);
    if (items) items.push(tx);
    else groups.set(day, [tx]);
  }

  const clock = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
  return [...groups]
    .sort(([a], [b]) => b - a)
    .map(([day, rows]) => ({
      dateKey: formatDay(day, locale),
      items: rows.sort(compareTransactionsDesc).map((tx) => ({
        tx,
        // A date-only entry has no meaningful time on its occurrence day.
        time: tx.occurrenceDate ? "" : clock.format(new Date(tx.createdAt)),
      })),
    }));
}

/**
 * True when a form's YYYY-MM-DD date value is before the user's local today.
 * Drives the "past net-worth history isn't recalculated" disclosure caption —
 * client-local today is deliberate; exactness doesn't matter for a caption.
 */
export function isBackdated(dateOnly: string, now: Date = new Date()): boolean {
  if (!dateOnly) return false;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
  return dateOnly < today;
}
