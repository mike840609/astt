"use client";

import { useId, useMemo, useCallback, useRef, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Area,
  AreaChart,
  Line,
  ReferenceDot,
  Customized,
  useActiveTooltipCoordinate,
  useActiveTooltipDataPoints,
  useXAxisScale,
  useYAxisScale,
  usePlotArea,
} from "recharts";
import { useContainerSize } from "@/hooks/use-container-size";
import { useTranslations, useLocale } from "next-intl";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { formatCurrency, getCurrencySymbol } from "@/lib/currencies";
import { formatChartTick, pctDecimals, signedPct, niceTicks } from "@/lib/chart-formatters";
import { useChartAnimation } from "@/hooks/use-chart-animation";
import { ChartTooltipContainer, ChartTooltipRow } from "@/components/ui/chart-tooltip";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { usePersistedRange } from "@/hooks/use-persisted-range";
import { useChartCrosshair } from "@/hooks/use-chart-crosshair";
import { useActiveDate } from "@/components/history/active-day-context";
import { taiwanCalendarDay } from "@/lib/app-day";
import {
  DEFAULT_TREND_RANGE,
  TREND_RANGES,
  TREND_RANGE_LABELS,
  findChartPoint,
  rangeCutoff,
  trendChartData,
  trendPeriodChange,
  trendWindow,
} from "@/components/dashboard/trend-chart-utils";

type SnapshotData = {
  date: string;
  netWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  label?: string | null;
  note?: string | null;
};

type ChartDataPoint = SnapshotData & { netWorthPct?: number; liveSegment?: number };

/** Live (unsnapshotted) balance appended after the last daily snapshot. */
type LivePoint = Pick<SnapshotData, "netWorth" | "totalAssets" | "totalLiabilities">;

/** Category key of the live point; never a date, so heatmap links skip it. */
const LIVE_DATE = "live";

const PCT_MODES = ["off", "on"] as const;
type PctMode = (typeof PCT_MODES)[number];

function TrendTooltip({
  active,
  payload,
  label,
  baseCurrency,
  privacyMode,
  isPercentMode,
}: {
  active?: boolean;
  payload?: { name: string; value: number; dataKey?: unknown; color?: string; stroke?: string }[];
  label?: string;
  baseCurrency: string;
  privacyMode: boolean;
  isPercentMode: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("trendChart");
  // The dashed live segment repeats the Area's value; it is a drawing aid only.
  const rows = payload?.filter((entry) => entry.dataKey !== "liveSegment") ?? [];
  if (!active || !rows.length || !label) return null;

  // `label` is a snapshot date: the UTC-midnight marker of a Taiwan business
  // day. Read it in UTC or every viewer west of UTC is shown the day before —
  // and the linked HistoryHeatmap in this same card would disagree with it.
  const formattedDate =
    label === LIVE_DATE
      ? t("liveNow")
      : new Date(label).toLocaleDateString(locale, {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        });

  const snapshot = rows[0] as
    | ({ payload?: ChartDataPoint } & {
        name: string;
        value: number;
        color?: string;
        stroke?: string;
      })
    | undefined;
  const snapshotLabel = privacyMode ? null : snapshot?.payload?.label;
  const snapshotNote = privacyMode ? null : snapshot?.payload?.note;

  const formatValue = (v: number) => {
    if (privacyMode) return "***";
    if (isPercentMode) return signedPct(v, 2);
    return formatCurrency(v, baseCurrency);
  };

  return (
    <ChartTooltipContainer title={formattedDate}>
      {(snapshotLabel || snapshotNote) && (
        <div className="mb-2 border-b border-border/60 pb-2">
          {snapshotLabel && (
            <p className="max-w-56 truncate text-sm font-medium text-foreground">{snapshotLabel}</p>
          )}
          {snapshotNote && (
            <p className="mt-0.5 max-w-56 text-xs leading-snug text-muted-foreground">
              {snapshotNote}
            </p>
          )}
        </div>
      )}
      {rows.map((entry, i) => (
        <ChartTooltipRow
          key={i}
          label={entry.name}
          value={formatValue(entry.value)}
          // The Area stroke can be a gradient url(); name the series color itself.
          indicatorColor="var(--trend-line)"
        />
      ))}
    </ChartTooltipContainer>
  );
}

function CrosshairLines() {
  const coordinate = useActiveTooltipCoordinate();
  const yScale = useYAxisScale();
  const dataPoints = useActiveTooltipDataPoints();
  const plotArea = usePlotArea();

  if (!coordinate || !yScale || !dataPoints?.[0] || !plotArea) return null;

  const x = coordinate.x;
  const dataPoint = dataPoints[0] as ChartDataPoint;
  const yValue = dataPoint.netWorthPct ?? dataPoint.netWorth;
  const y = yScale(yValue);
  if (y == null) return null;

  const stroke = "var(--muted-foreground)";
  return (
    <g pointerEvents="none">
      <line
        x1={x}
        y1={plotArea.y}
        x2={x}
        y2={plotArea.y + plotArea.height}
        stroke={stroke}
        strokeWidth={1}
        strokeDasharray="4 3"
        strokeOpacity={0.5}
      />
      <line
        x1={plotArea.x}
        y1={y}
        x2={plotArea.x + plotArea.width}
        y2={y}
        stroke={stroke}
        strokeWidth={1}
        strokeDasharray="4 3"
        strokeOpacity={0.5}
      />
    </g>
  );
}

export function TrendChart({
  snapshots,
  baseCurrency = "USD",
  hideRangeFilter = false,
  footer,
  live,
}: {
  snapshots: SnapshotData[];
  baseCurrency?: string;
  hideRangeFilter?: boolean;
  footer?: ReactNode;
  /** Current balance; drawn as a dashed "now" segment so the chart ends where the hero does. */
  live?: LivePoint;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { width: containerWidth, height: containerHeight } = useContainerSize(containerRef);
  const [range, setRange] = usePersistedRange<string>(
    "trend-chart",
    DEFAULT_TREND_RANGE,
    TREND_RANGE_LABELS,
  );
  const [pctMode, setPctMode] = usePersistedRange<PctMode>("trend-pct-mode", "off", PCT_MODES);
  const t = useTranslations("trendChart");
  const locale = useLocale();
  const { privacyMode } = usePrivacyMode();
  const { isAnimationActive, onAnimationEnd } = useChartAnimation();
  const { handlers: crosshairHandlers } = useChartCrosshair();
  const shouldReduceMotion = useReducedMotion();
  const rangeFadeTransition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.18, ease: [0.16, 1, 0.3, 1] as const };

  // Safe: usePersistedRange only ever returns a label from TREND_RANGE_LABELS.
  const selectedRange = TREND_RANGES.find((r) => r.label === range)!;
  const isPercentMode = pctMode === "on";
  const currencySymbol = getCurrencySymbol(baseCurrency);

  const xTickFormatter = useCallback(
    (v: string) => {
      if (v === LIVE_DATE) return t("liveNow");
      const d = new Date(v);
      return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    },
    [t],
  );

  const yTickFormatter = useCallback(
    (v: number, step?: number) => {
      if (privacyMode) return "";
      if (isPercentMode) return signedPct(v, pctDecimals(step));
      return formatChartTick(v, locale, step);
    },
    [privacyMode, isPercentMode, locale],
  );

  // Dashboard only: today's business day, so future-dated snapshots never plot after "now".
  const todayKey = live ? taiwanCalendarDay(new Date()).toISOString().slice(0, 10) : undefined;
  const filtered = useMemo(() => {
    const past = todayKey ? snapshots.filter((s) => s.date <= todayKey) : snapshots;
    if (hideRangeFilter || selectedRange.days === Infinity) return past;
    // Cut on the same business day the snapshots are stamped with. A cutoff
    // built from the viewer's clock lands mid-day against UTC-midnight dates:
    // YTD dropped Jan 1 for anyone west of UTC, and 1M floated between 30 and 31
    // buckets depending on the hour. `days - 1` makes the window exactly `days`
    // calendar days wide, ending on today's business day — so between 00:00 and
    // 05:30 Taipei it plots 29 points, the newest day being one the cron has not
    // written yet (the same gap the heatmap paints as an empty past cell).
    const today = taiwanCalendarDay(new Date());
    const cutoff = rangeCutoff(selectedRange, today, Boolean(live));
    // Dashboard (live) ranges open on the same baseline as its period changes.
    return trendWindow(past, cutoff, Boolean(live));
  }, [snapshots, selectedRange, hideRangeFilter, live, todayKey]);

  // The window always ends on today's business day, so the live balance is the
  // range's true endpoint. Skip it only when it equals the last snapshot, so
  // the chart ends on the same balance as the net-worth card.
  const series = useMemo((): SnapshotData[] => {
    const last = filtered.at(-1);
    if (!live || !last || live.netWorth === last.netWorth) return filtered;
    return [...filtered, { date: LIVE_DATE, ...live }];
  }, [filtered, live]);
  const hasLive = series !== filtered;

  const chartData = useMemo(
    (): ChartDataPoint[] => trendChartData(series, isPercentMode, hasLive, Boolean(live)),
    [series, hasLive, isPercentMode, live],
  );
  // Privacy mode keeps the (blurred, empty) chart: the notice would reveal a zero opening balance.
  const pctUnavailable =
    !privacyMode && isPercentMode && series.length > 0 && series[0].netWorth === 0;
  const strokeId = `trend-stroke-${useId().replace(/[^\w-]/g, "")}`;
  // Category points are evenly spaced, so the last segment starts at (n-2)/(n-1).
  const solidUntil = hasLive ? (chartData.length - 2) / (chartData.length - 1) : 1;

  // ponytail: inline so it closes over chartData — recharts 3.8 has no hook to
  // read the chart's data array inside a Customized child. Only this component
  // subscribes to the active day, so a hover repaints just the marker.
  const LinkedMarker = () => {
    const activeDate = useActiveDate();
    const xScale = useXAxisScale() as
      | (((value: string) => number | undefined) & { bandwidth?: () => number })
      | undefined;
    const yScale = useYAxisScale();
    const plotArea = usePlotArea();

    const point = findChartPoint(chartData, activeDate);
    if (!point || !xScale || !yScale || !plotArea) return null;

    const rawX = xScale(point.date);
    if (rawX == null) return null;
    const band = typeof xScale.bandwidth === "function" ? xScale.bandwidth() / 2 : 0;
    const x = rawX + band;

    const yValue = point.netWorthPct ?? point.netWorth;
    const y = yScale(yValue);
    if (y == null) return null;

    return (
      <g pointerEvents="none">
        <line
          x1={x}
          y1={plotArea.y}
          x2={x}
          y2={plotArea.y + plotArea.height}
          stroke="var(--trend-line)"
          strokeWidth={1}
          strokeDasharray="4 3"
          strokeOpacity={0.6}
        />
        <circle
          cx={x}
          cy={y}
          r={4}
          fill="var(--trend-line)"
          stroke="var(--background)"
          strokeWidth={2}
        />
      </g>
    );
  };

  const periodChange = useMemo(
    () => trendPeriodChange(filtered, live?.netWorth, todayKey),
    [filtered, live?.netWorth, todayKey],
  );
  // Same precision as the period-changes card: cents only under $1.
  const badgeAmount = { maxDecimals: Math.abs(periodChange?.delta ?? 0) < 1 ? 2 : 0 };

  // Fit the Y-axis to the visible range (with breathing room) instead of
  // anchoring at zero. Net-worth series rarely approach zero, so a 0-based
  // axis spends most of the canvas on empty space and flattens the trend.
  // Percent mode already centers on its own baseline, so leave it to recharts.
  const yDomain = useMemo<[number, number] | undefined>(() => {
    if (isPercentMode || series.length === 0) return undefined;
    let min = Infinity;
    let max = -Infinity;
    for (const s of series) {
      if (s.netWorth < min) min = s.netWorth;
      if (s.netWorth > max) max = s.netWorth;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return undefined;
    if (min === max) {
      const pad = Math.abs(min) * 0.05 || 1;
      return [min - pad, max + pad];
    }
    const pad = (max - min) * 0.18;
    return [min - pad, max + pad];
  }, [series, isPercentMode]);
  // Round the padded domain out to nice ticks; recharts would otherwise split the
  // raw range into fractions that format to duplicate labels (2.0M, 2.0M).
  const yAxisTicks = useMemo(() => {
    if (yDomain) return niceTicks(yDomain[0], yDomain[1]);
    if (!isPercentMode) return undefined;
    // Percent mode: nice ticks over the baseline and the data, so labels can carry
    // as many decimals as the step needs instead of repeating "+0.1%".
    let min = 0;
    let max = 0;
    for (const d of chartData) {
      const v = d.netWorthPct;
      if (v === undefined || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return max > min ? niceTicks(min, max) : { ticks: [-1, 0, 1], step: 1 };
  }, [yDomain, isPercentMode, chartData]);
  // Fit the axis to its longest label (~7px a character at 12px, plus tick and margin).
  const yAxisWidth =
    isPercentMode && yAxisTicks && !privacyMode
      ? Math.max(
          42,
          8 +
            7 * Math.max(...yAxisTicks.ticks.map((v) => yTickFormatter(v, yAxisTicks.step).length)),
        )
      : 42;

  return (
    <Card className="relative h-full flex flex-col pb-0">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 pb-2">
        <div className="flex flex-col gap-1 min-w-0">
          <CardTitle className="text-foreground">{t("title")}</CardTitle>
          {periodChange && (
            <div
              aria-label={
                privacyMode
                  ? undefined
                  : `${t("seriesChange")}: ${periodChange.delta >= 0 ? "+" : ""}${formatCurrency(periodChange.delta, baseCurrency, badgeAmount)}${periodChange.pct !== null ? ` (${periodChange.delta >= 0 ? "+" : ""}${periodChange.pct.toFixed(1)}%)` : ""}`
              }
              aria-hidden={privacyMode || undefined}
              className={`inline-flex items-center gap-1 rounded text-sm font-medium tabular-nums classic:px-2 classic:py-0.5 ${
                periodChange.delta >= 0
                  ? "text-[var(--gain-ink)] classic:bg-[var(--gain)]/10"
                  : "text-[var(--loss-ink)] classic:bg-[var(--loss)]/10"
              }`}
            >
              {privacyMode ? (
                "***"
              ) : (
                <>
                  {periodChange.delta >= 0 ? "+" : ""}
                  {formatCurrency(periodChange.delta, baseCurrency, badgeAmount)}
                  {periodChange.pct !== null && (
                    <span>
                      ({periodChange.delta >= 0 ? "+" : ""}
                      {periodChange.pct.toFixed(1)}%)
                    </span>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {!hideRangeFilter && (
          // On phones the value toggle joins the title and the ranges get a full row, so
          // each keeps a 44 px target.
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-0.5 max-sm:pointer-coarse:contents">
            <SegmentedControl
              variant="pill"
              size="xs"
              options={TREND_RANGES.map((r) => ({
                value: r.label,
                label: t(`range${r.label}` as "rangeAll"),
              }))}
              value={range}
              onValueChange={setRange}
              aria-label={t("title")}
              className="justify-end gap-0.5 p-0 max-sm:pointer-coarse:order-last max-sm:pointer-coarse:mt-2.5 max-sm:pointer-coarse:w-full max-sm:pointer-coarse:justify-between"
            />
            <div className="mx-1 h-3 w-px bg-border max-sm:pointer-coarse:hidden" />
            <SegmentedControl
              variant="pill"
              size="xs"
              options={[
                { value: "off", label: currencySymbol, title: t("absToggleTitle") },
                { value: "on", label: "%", title: t("pctToggleTitle") },
              ]}
              value={pctMode}
              onValueChange={setPctMode}
              aria-label={t("valueModeLabel")}
              className="gap-0 classic:bg-muted classic:p-0.5"
              itemClassName="tabular-nums"
            />
          </div>
        )}
      </CardHeader>
      <CardContent className="px-4 pb-0 flex-1 flex flex-col">
        {filtered.length === 0 || pctUnavailable ? (
          <div className="flex-1 min-h-[240px] lg:min-h-[340px] flex items-center justify-center text-muted-foreground text-sm">
            {pctUnavailable ? t("pctUnavailable") : t("noData")}
          </div>
        ) : (
          <div
            ref={containerRef}
            className={`relative flex-1 min-h-[240px] lg:min-h-[340px] transition-[filter] duration-300 ${privacyMode ? "blur-sm pointer-events-none select-none" : ""}`}
          >
            {containerWidth > 0 && containerHeight > 0 && (
              <motion.div
                key={range}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={rangeFadeTransition}
                style={{ width: containerWidth, height: containerHeight }}
              >
                <AreaChart
                  width={containerWidth}
                  height={containerHeight}
                  data={chartData}
                  margin={{ top: 5, right: 5, left: 0, bottom: 0 }}
                  {...crosshairHandlers}
                >
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis
                    dataKey="date"
                    height={28}
                    tick={{ fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={48}
                    tickFormatter={xTickFormatter}
                  />
                  <YAxis
                    width={yAxisWidth}
                    tick={{ fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v: number) => yTickFormatter(v, yAxisTicks?.step)}
                    ticks={yAxisTicks?.ticks}
                    // niceTicks already caps the count; don't let recharts thin it unevenly.
                    interval={yAxisTicks ? 0 : undefined}
                    domain={
                      yAxisTicks
                        ? [yAxisTicks.ticks[0], yAxisTicks.ticks[yAxisTicks.ticks.length - 1]]
                        : ["auto", "auto"]
                    }
                  />
                  <Tooltip
                    cursor={false}
                    content={
                      <TrendTooltip
                        baseCurrency={baseCurrency}
                        privacyMode={privacyMode}
                        isPercentMode={isPercentMode}
                      />
                    }
                  />
                  <Customized component={CrosshairLines} />
                  <Customized component={LinkedMarker} />
                  <defs>
                    <linearGradient id={strokeId} x1="0" y1="0" x2="1" y2="0">
                      <stop offset={solidUntil} stopColor="var(--trend-line)" />
                      <stop offset={solidUntil} stopColor="var(--trend-line)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <Area
                    type="monotone"
                    dataKey={isPercentMode ? "netWorthPct" : "netWorth"}
                    stroke={hasLive ? `url(#${strokeId})` : "var(--trend-line)"}
                    fill="var(--trend-fill)"
                    fillOpacity={1}
                    strokeWidth={2}
                    name={t("seriesName")}
                    isAnimationActive={isAnimationActive}
                    onAnimationEnd={onAnimationEnd}
                  />
                  {hasLive && (
                    <Line
                      type="linear"
                      dataKey="liveSegment"
                      stroke="var(--trend-line)"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                      tooltipType="none"
                      isAnimationActive={false}
                      dot={false}
                      activeDot={false}
                    />
                  )}
                  {hasLive && (
                    // One node for the live endpoint instead of a dot callback per point.
                    <ReferenceDot
                      x={LIVE_DATE}
                      y={chartData.at(-1)?.liveSegment}
                      r={3.5}
                      fill="var(--card)"
                      stroke="var(--trend-line)"
                      strokeWidth={2}
                    />
                  )}
                </AreaChart>
              </motion.div>
            )}
          </div>
        )}
      </CardContent>
      {footer && <div className="px-(--inset) pt-2 pb-3">{footer}</div>}
    </Card>
  );
}
