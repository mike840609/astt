/**
 * The app's business day is the Taiwan calendar day (UTC+8, no DST): the
 * daily cron fires 21:30 UTC = 05:30 Taipei, and NetWorthSnapshot.date is
 * stamped with this day. Anything that must agree with snapshot bucketing
 * (recurring materialization, "today" checks) should use this helper, not
 * the raw UTC day.
 */
const TAIWAN_OFFSET_MS = 8 * 60 * 60 * 1000;

/** UTC-midnight Date of the Taiwan calendar day containing `now`. */
export function taiwanCalendarDay(now: Date): Date {
  const shifted = new Date(now.getTime() + TAIWAN_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}

/**
 * Stand-in for a snapshot's createdAt when a backup or fixture has none:
 * 06:00 Taipei on its business day `date`, just after the daily cron that
 * writes it (21:30 UTC the previous day = 05:30 Taipei, done within a minute).
 * The analysis contribution floor (#509) reads createdAt: "now" would drop every
 * earlier deposit (#841), and anything at or before the cron run would count
 * the recurring rows that run posted, which the snapshot already includes.
 */
export const SNAPSHOT_CREATED_AT_OFFSET_MS = 120 * 60 * 1000;

export function snapshotCronInstant(date: Date | string): Date {
  return new Date(new Date(date).getTime() - SNAPSHOT_CREATED_AT_OFFSET_MS);
}
