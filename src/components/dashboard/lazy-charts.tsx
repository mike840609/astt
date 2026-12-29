"use client";

import dynamic from "next/dynamic";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HeatmapSkeleton, TrendChartSkeleton } from "@/components/dashboard/trend-chart-skeleton";

function ChartSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-2">
        <Skeleton className="h-5 w-32" />
      </CardHeader>
      <CardContent>
        <Skeleton className="h-[250px]" />
      </CardContent>
    </Card>
  );
}

export const LazyTrendChart = dynamic(() => import("./trend-chart").then((m) => m.TrendChart), {
  loading: () => <TrendChartSkeleton />,
});

export const LazyAllocationChart = dynamic(
  () => import("./allocation-chart").then((m) => m.AllocationChart),
  { loading: () => <ChartSkeleton /> },
);

export const LazyCurrencyExposureChart = dynamic(
  () => import("./currency-exposure-chart").then((m) => m.CurrencyExposureChart),
  { loading: () => <ChartSkeleton /> },
);

// An eager Treemap import would bring Recharts into the initial mobile bundle
// even while the portfolio is offscreen. The parent Suspense owns its fallback.
export const LazyPortfolioHeatmap = dynamic(() =>
  import("@/components/analysis/portfolio-heatmap").then((m) => m.PortfolioHeatmap),
);

// The phone dashboard defers these sections. Keep their code behind the
// same boundary so the initial document doesn't preload offscreen controls.
// On desktop, render each interactive section once its chunk is ready. Showing
// its server HTML first lets hydration replace it with the skeleton again.
export const LazyHistoryHeatmap = dynamic(
  () => import("@/components/history/history-heatmap").then((m) => m.HistoryHeatmap),
  { ssr: false, loading: () => <HeatmapSkeleton /> },
);

export const LazyAccountsSummary = dynamic(
  () => import("./accounts-summary").then((m) => m.AccountsSummary),
  { ssr: false, loading: () => <Skeleton aria-hidden className="h-56 rounded-2xl" /> },
);
