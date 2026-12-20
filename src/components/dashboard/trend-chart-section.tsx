import type { ComponentProps, ReactNode } from "react";
import { LazyTrendChart } from "@/components/dashboard/lazy-charts";

export function TrendChartSection({
  baseCurrency,
  snapshots,
  live,
  footer,
}: {
  baseCurrency: string;
  snapshots: ComponentProps<typeof LazyTrendChart>["snapshots"];
  live?: ComponentProps<typeof LazyTrendChart>["live"];
  footer?: ReactNode;
}) {
  return (
    <LazyTrendChart baseCurrency={baseCurrency} snapshots={snapshots} live={live} footer={footer} />
  );
}
