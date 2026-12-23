const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Twelve months of calendar days, both ends included, as UTC-midnight markers.
 * Page 0 ends today; every further page ends the day before the previous one starts.
 */
export function activityWindow(today: Date, page = 0) {
  const sameDay = (yearsBack: number) =>
    Date.UTC(today.getUTCFullYear() - yearsBack, today.getUTCMonth(), today.getUTCDate());
  return { start: new Date(sameDay(page + 1) + DAY_MS), end: new Date(sameDay(page)) };
}
