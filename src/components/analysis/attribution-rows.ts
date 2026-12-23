import type { AttributionItem } from "@/lib/services/analysis-service";

/** `category` is null for the row that combines several accounts. */
export type AttributionRow = Omit<AttributionItem, "category"> & { category: string | null };

const NAMED_ROWS = 10;

/** The ten largest accounts (items arrive sorted), and the rest summed into one row. */
export function attributionRows(
  items: AttributionItem[],
  othersLabel: (count: number) => string,
): AttributionRow[] {
  const rest = items.slice(NAMED_ROWS);
  if (rest.length === 0) return items;
  const sum = (pick: (item: AttributionItem) => number) =>
    rest.reduce((total, item) => total + pick(item), 0);
  return [
    ...items.slice(0, NAMED_ROWS),
    {
      accountId: "others",
      accountName: othersLabel(rest.length),
      category: null,
      startValue: sum((i) => i.startValue),
      endValue: sum((i) => i.endValue),
      totalDelta: sum((i) => i.totalDelta),
      cashContribution: sum((i) => i.cashContribution),
      marketPerformance: sum((i) => i.marketPerformance),
    },
  ];
}
