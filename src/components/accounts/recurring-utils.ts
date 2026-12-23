import { taiwanCalendarDay } from "@/lib/app-day";

/** Formats a YYYY-MM-DD calendar day as a localized medium date (e.g. "Jun 15, 2026"). */
export function formatRunDate(dateOnly: string, locale: string): string {
  // Parse as local midnight so the displayed day matches the stored calendar day.
  const d = new Date(`${dateOnly}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateOnly;
  return d.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
}

/** The runs that have arrived but not posted yet; a posted run changes the list. */
export function dueRules(
  rules: { id: string; isActive: boolean; nextRunDate: string }[],
  now: Date = new Date(),
): string[] {
  const today = taiwanCalendarDay(now).toISOString().slice(0, 10);
  return rules
    .filter((rule) => rule.isActive && rule.nextRunDate <= today)
    .map((rule) => `${rule.id} ${rule.nextRunDate}`);
}

/**
 * Checks the due runs after each delay and calls `onPosted` when one of them is
 * gone. Stops when nothing is due, and in any case after the last delay: a buy
 * without a usable price stays due until the nightly job. `next` resolves null
 * when the check failed.
 */
export async function watchDueRules(
  due: string[],
  next: () => Promise<string[] | null>,
  onPosted: () => void,
  delaysMs: number[] = [1000, 2000, 4000, 8000, 15000],
): Promise<void> {
  for (const delay of delaysMs) {
    if (due.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    const now = await next();
    if (!now) continue;
    if (due.some((run) => !now.includes(run))) onPosted();
    due = now;
  }
}
