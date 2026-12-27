"use client";

import dynamic from "next/dynamic";
import { TrendChartSkeleton } from "@/components/dashboard/trend-chart-skeleton";

export const LazyTrendChart = dynamic(() => import("./trend-chart").then((m) => m.TrendChart), {
  loading: () => <TrendChartSkeleton />,
});
