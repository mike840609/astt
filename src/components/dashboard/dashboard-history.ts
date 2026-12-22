import { taiwanCalendarDay } from "@/lib/app-day";
import type { NormalizedSnapshot } from "@/lib/services/history-service";

// Both charts share this array across the server/client boundary. Older dates
// still need amounts and annotations for the full-range trend tooltip, but only
// the current year's heatmap offers editing and needs snapshot IDs.
// `added` gives what accounts added after a snapshot add to it as a baseline.
export function dashboardHistory(
  history: NormalizedSnapshot[],
  now: Date,
  added: (date: string) => number = () => 0,
) {
  const year = String(taiwanCalendarDay(now).getUTCFullYear());
  return history.map(({ id, date, netWorth, totalAssets, totalLiabilities, label, note }) => {
    const newAccounts = added(date);
    return {
      date,
      netWorth,
      totalAssets,
      totalLiabilities,
      ...(newAccounts !== 0 ? { newAccounts } : {}),
      ...(date.startsWith(year) ? { id } : {}),
      ...(label ? { label } : {}),
      ...(note ? { note } : {}),
    };
  });
}
