import { taiwanCalendarDay } from "@/lib/app-day";

/** Formats a YYYY-MM-DD calendar day as a localized medium date (e.g. "Jun 15, 2026"). */
export function formatRunDate(dateOnly: string): string {
  // Parse as local midnight so the displayed day matches the stored calendar day.
  const d = new Date(`${dateOnly}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateOnly;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** True while an active rule's next run date has arrived but it has not posted yet. */
export function hasDueRule(
  rules: { isActive: boolean; nextRunDate: string }[],
  now: Date = new Date(),
): boolean {
  const today = taiwanCalendarDay(now).toISOString().slice(0, 10);
  return rules.some((rule) => rule.isActive && rule.nextRunDate <= today);
}

/**
 * Polls until no rule is due any more. Resolves false when one still is after the
 * last delay: a buy without a usable price stays due until the nightly job.
 */
export async function waitUntilPosted(
  isDue: () => Promise<boolean>,
  delaysMs: number[] = [1000, 2000, 4000],
): Promise<boolean> {
  for (const delay of delaysMs) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (!(await isDue())) return true;
  }
  return false;
}
