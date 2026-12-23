import { activityWindow } from "@/components/history/activity-window";
import { taiwanCalendarDay } from "@/lib/app-day";
import type { NormalizedSnapshot } from "@/lib/services/history-service";

// Both charts share this array across the server/client boundary. Older dates
// still need amounts and annotations for the full-range trend tooltip, but only
// the twelve months the heatmap opens with offer editing and need snapshot IDs.
export function dashboardHistory(history: NormalizedSnapshot[], now: Date) {
  const editableFrom = activityWindow(taiwanCalendarDay(now)).start.toISOString().slice(0, 10);
  return history.map(({ id, date, netWorth, totalAssets, totalLiabilities, label, note }) => ({
    date,
    netWorth,
    totalAssets,
    totalLiabilities,
    ...(date >= editableFrom ? { id } : {}),
    ...(label ? { label } : {}),
    ...(note ? { note } : {}),
  }));
}
