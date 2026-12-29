"use client";

import { startTransition, useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, ChevronDown, Flag, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { formatCurrency, formatNumber, getCurrencySymbol } from "@/lib/currencies";
import { maskAmountInput, formatAmountInput, parseBoundedAmount } from "@/lib/amount-input";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { CLIENT_STORAGE_KEYS, readClientStorage, writeClientStorage } from "@/lib/client-storage";
import { useDensity } from "@/components/layout/density-context";
import { useCountUp } from "@/hooks/use-count-up";
import { useIsViewportReady } from "@/hooks/use-is-mobile";
import type { ProjectionData } from "@/lib/services/projection-service";
import type { ChartPoint } from "./projection-chart";
import { LazyProjectionChart } from "./lazy-projection-chart";
import { ProjectionOnboarding } from "./projection-onboarding";
import { ProjectionSkeleton } from "./projection-skeleton";
import {
  buildMilestones,
  computeProjection,
  MAX_YEARS,
  parseRate,
  type MilestoneSpec,
} from "./projection-math";

const GUIDE_STORAGE_KEY = CLIENT_STORAGE_KEYS.projectionsGuideOpen;
const GUIDE_VALUES = ["1", "0"] as const;
const DEFAULT_HORIZON = 30;

type Lens = "nominal" | "real";

// Keep animation frames local to the amount so the chart and sliders stay still.
function ProjectedAmount({
  amount,
  currency,
  privacyMode,
}: {
  amount: number;
  currency: string;
  privacyMode: boolean;
}) {
  const value = useCountUp(amount, 650);
  return privacyMode ? "***" : formatCurrency(value, currency);
}

function SliderField({
  label,
  hint,
  value,
  onChange,
  min,
  max,
  step,
  suffix,
}: {
  label: string;
  hint?: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  suffix: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <Label className="text-xs font-medium">{label}</Label>
        <span className="font-mono text-sm font-medium tabular-nums">
          {formatNumber(value, step < 1 ? 1 : 0)}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="range-slider relative block h-5 w-full pointer-coarse:-my-2 pointer-coarse:h-11"
        style={{ "--range-ratio": (value - min) / (max - min) } as CSSProperties}
      />
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

// The calculator below only renders in the browser, so storage can be read while
// the state is created and the first paint already shows the remembered values.
function readStored(storageKey: string) {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    // Storage can be unavailable in private browsing.
    return null;
  }
}

function writeStored(storageKey: string, value: number | null) {
  try {
    if (value === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, String(value));
  } catch {
    // Edits still apply in memory.
  }
}

// Keep only explicit edits. An untouched estimate follows fresh data, while an
// explicit zero (or an edit equal to the estimate) remains an override. Amounts
// are private: PurgeNavCache clears them when the session ends.
function useProjectionAmount(storageKey: string, fallback: number) {
  const [override, setOverride] = useState(() =>
    parseBoundedAmount(readStored(storageKey) ?? "", 6),
  );
  function update(value: number | null) {
    setOverride(value);
    writeStored(storageKey, value);
  }
  return { value: override ?? fallback, onChange: update, overridden: override != null };
}

const RATES = {
  return: { min: 0, max: 15, step: 0.5, initial: 7 },
  inflation: { min: 0, max: 8, step: 0.1, initial: 2.5 },
  withdrawal: { min: 1, max: 8, step: 0.1, initial: 4 },
} as const;

function useProjectionRate(field: keyof typeof RATES) {
  const { initial, ...slider } = RATES[field];
  const storageKey = CLIENT_STORAGE_KEYS.projectionRate(field);
  const [value, setValue] = useState<number>(
    () => parseRate(readStored(storageKey), slider) ?? initial,
  );
  function update(next: number | null) {
    setValue(next ?? initial);
    writeStored(storageKey, next);
  }
  return { value, slider, onChange: update, reset: () => update(null) };
}

function NumberInput({
  label,
  hint,
  value,
  onChange,
  prefix,
}: {
  label: string;
  hint?: string;
  value: number | null;
  onChange: (v: number | null) => void;
  prefix?: string;
}) {
  const { privacyMode } = usePrivacyMode();
  const t = useTranslations("projections");
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const [draft, setDraft] = useState<string | null>(null);
  const display = draft ?? (value == null ? "" : formatAmountInput(value, 6));
  const invalid =
    draft !== null && draft !== "" && parseBoundedAmount(draft.replaceAll(",", ""), 6) === null;
  const description = privacyMode
    ? t("privateAssumption")
    : invalid
      ? t(draft.startsWith("-") ? "negativeAssumption" : "invalidAssumption")
      : hint;

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    // Keep a leading minus in the draft so typing "-5000" cannot become a deposit.
    const raw = e.target.value.replace(/^−/, "-");
    const negative = raw.startsWith("-");
    const masked = maskAmountInput(negative ? raw.slice(1) : raw);
    if (masked === null) return;
    const next = negative ? "-" + masked : masked;
    setDraft(next);
    if (!next) {
      onChange(null);
      return;
    }
    const parsed = parseBoundedAmount(next.replaceAll(",", ""), 6);
    if (parsed !== null) onChange(parsed);
  }

  function handleBlur() {
    if (invalid) return;
    setDraft(null);
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={inputId} className="text-xs font-medium">
        {label}
      </Label>
      <div className="relative flex items-center">
        {prefix && (
          <span className="pointer-events-none absolute left-3 text-sm text-muted-foreground select-none">
            {prefix}
          </span>
        )}
        <Input
          id={inputId}
          aria-describedby={description ? hintId : undefined}
          aria-invalid={(!privacyMode && invalid) || undefined}
          type="text"
          inputMode="decimal"
          value={privacyMode ? "" : display}
          placeholder={privacyMode ? "***" : "0"}
          readOnly={privacyMode}
          onChange={privacyMode ? undefined : handleChange}
          onBlur={privacyMode ? undefined : handleBlur}
          className="h-9 pointer-coarse:h-11 text-sm"
          style={
            prefix ? { paddingLeft: `calc(0.75rem + ${prefix.length}ch + 0.5rem)` } : undefined
          }
        />
      </div>
      {description && (
        <p
          id={hintId}
          role={!privacyMode && invalid ? "alert" : undefined}
          className={`text-xs leading-relaxed ${!privacyMode && invalid ? "text-destructive" : "text-muted-foreground"}`}
        >
          {description}
        </p>
      )}
    </div>
  );
}

function MilestoneTimeline({
  milestones,
  t,
}: {
  milestones: MilestoneSpec[];
  t: ReturnType<typeof useTranslations<"projections">>;
}) {
  const n = milestones.length;
  if (n === 0) return null;

  const inset = 100 / (2 * n);
  const lastReached = milestones.reduce((acc, m, i) => (m.reached ? i : acc), -1);
  const fillRight =
    lastReached >= 0
      ? n > 1
        ? inset + (lastReached / (n - 1)) * (100 - 2 * inset)
        : 100 - inset
      : inset;

  function detail(m: MilestoneSpec) {
    if (m.reached) return t("milestoneReached");
    if (m.year != null) return `${m.year} · ${t("yearsAway", { years: m.yearsAway ?? 0 })}`;
    return t("milestoneBeyond", { years: MAX_YEARS });
  }

  return (
    <div className="relative pt-1">
      {/* Base track + reached fill, behind the nodes */}
      <div
        className="absolute top-4 h-px bg-border"
        style={{ left: `${inset}%`, right: `${inset}%` }}
        aria-hidden
      />
      {lastReached >= 0 && (
        <div
          className="absolute top-4 h-px bg-primary"
          style={{ left: `${inset}%`, right: `${100 - fillRight}%` }}
          aria-hidden
        />
      )}
      <ol className="relative flex">
        {milestones.map((m) => {
          const state = m.reached ? "reached" : m.year != null ? "upcoming" : "beyond";
          return (
            <li key={m.key} className="flex flex-1 flex-col items-center gap-2 px-1 text-center">
              <span
                className={
                  "flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold " +
                  (state === "reached"
                    ? "bg-primary text-primary-foreground"
                    : state === "upcoming"
                      ? "border-2 border-primary bg-card text-primary"
                      : "border border-border bg-muted text-muted-foreground")
                }
              >
                {state === "reached" ? (
                  <Check className="h-4 w-4" />
                ) : state === "upcoming" ? (
                  <Flag className="h-3.5 w-3.5" />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
                )}
              </span>
              <span className="text-xs leading-tight font-medium">{t(m.key)}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{detail(m)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

interface Props {
  userId: string;
  projectionData: ProjectionData;
  baseCurrency: string;
}

export function ProjectionView(props: Props) {
  const hydrated = useIsViewportReady();
  if (!props.projectionData.hasData)
    return <ProjectionOnboarding hasAccounts={props.projectionData.hasAccounts} />;
  // The remembered assumptions are only known in the browser. Rendering the page
  // with the defaults first would show one answer and then jump to another.
  if (!hydrated) return <ProjectionSkeleton />;
  // Reset drafts as well as restored balances when the account or currency changes.
  return <ProjectionCalculator key={`${props.userId}:${props.baseCurrency}`} {...props} />;
}

function ProjectionCalculator({ userId, projectionData, baseCurrency }: Props) {
  const { latestNetWorth, trailing12mSavings, annualSnapshots } = projectionData;
  const t = useTranslations("projections");
  const locale = useLocale();
  const { privacyMode } = usePrivacyMode();
  const { density } = useDensity();
  const isCompact = density === "compact";

  const currentYear = new Date().getFullYear();
  const lastHistoricalYear = annualSnapshots.at(-1)?.year ?? currentYear;

  const expenses = useProjectionAmount(
    CLIENT_STORAGE_KEYS.projectionAmount(userId, baseCurrency, "expenses"),
    0,
  );
  const savings = useProjectionAmount(
    CLIENT_STORAGE_KEYS.projectionAmount(userId, baseCurrency, "savings"),
    Math.max(0, Math.round(trailing12mSavings)),
  );
  const annualExpenses = expenses.value;
  const annualSavings = savings.value;
  const returnRate = useProjectionRate("return");
  const withdrawal = useProjectionRate("withdrawal");
  const inflationRate = useProjectionRate("inflation");
  const expectedReturn = returnRate.value;
  const withdrawalRate = withdrawal.value;
  const inflation = inflationRate.value;
  // Remounts the amount fields on reset, which also drops a half-typed value.
  const [resetCount, setResetCount] = useState(0);
  const [lens, setLens] = useState<Lens>("nominal");
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(
    () =>
      startTransition(() =>
        setGuideOpen(
          readClientStorage(window.localStorage, GUIDE_STORAGE_KEY, GUIDE_VALUES) === "1",
        ),
      ),
    [],
  );

  const toggleGuide = () => {
    const next = !guideOpen;
    setGuideOpen(next);
    writeClientStorage(window.localStorage, GUIDE_STORAGE_KEY, next ? "1" : "0");
  };

  function restoreDefaults() {
    for (const rate of [returnRate, withdrawal, inflationRate]) rate.reset();
    expenses.onChange(null);
    savings.onChange(null);
    setResetCount((count) => count + 1);
  }

  const projection = useMemo(
    () =>
      computeProjection(
        latestNetWorth,
        annualExpenses,
        annualSavings,
        expectedReturn / 100,
        withdrawalRate / 100,
        inflation / 100,
        lastHistoricalYear,
      ),
    [
      latestNetWorth,
      annualExpenses,
      annualSavings,
      expectedReturn,
      withdrawalRate,
      inflation,
      lastHistoricalYear,
    ],
  );

  const { fireNumber, fireYear, yearsToFire, progressPct, points } = projection;

  const milestones = useMemo(
    () => buildMilestones(points, latestNetWorth, fireNumber),
    [points, latestNetWorth, fireNumber],
  );

  const chartData = useMemo((): ChartPoint[] => {
    const horizonYear = fireYear != null ? fireYear + 3 : lastHistoricalYear + DEFAULT_HORIZON;
    const historicalYears = new Set(annualSnapshots.map((s) => s.year));

    // The FIRE number is in today's dollars; in nominal terms it grows with inflation.
    const target = (year: number) =>
      fireNumber > 0
        ? fireNumber * (1 + inflation / 100) ** (year - lastHistoricalYear)
        : undefined;
    // The projection starts from the live value (points[0]), so join the history there.
    const result: ChartPoint[] = annualSnapshots.map((s) => ({
      year: s.year,
      historical: s.netWorth,
      projected: s.year === lastHistoricalYear ? points[0].nominal : undefined,
      projectedReal: s.year === lastHistoricalYear ? points[0].real : undefined,
      target: target(s.year),
    }));

    for (const p of points) {
      if (historicalYears.has(p.year)) continue;
      if (p.year > horizonYear) break;
      result.push({
        year: p.year,
        projected: p.nominal,
        projectedReal: p.real,
        target: target(p.year),
      });
    }

    return result.sort((a, b) => a.year - b.year);
  }, [annualSnapshots, points, fireYear, lastHistoricalYear, fireNumber, inflation]);

  // Headline projected value (lens-aware), at the FIRE year or the default horizon.
  const horizonYear = fireYear ?? lastHistoricalYear + DEFAULT_HORIZON;
  const horizonPoint = points.find((p) => p.year === horizonYear) ?? points.at(-1) ?? null;
  const projectedValue = horizonPoint
    ? lens === "real"
      ? horizonPoint.real
      : horizonPoint.nominal
    : 0;
  const mask = (s: string) => (privacyMode ? "***" : s);

  const hasExpenses = annualExpenses > 0;
  const reachable = fireYear != null;
  const alreadyFI = yearsToFire === 0;

  const headline = !hasExpenses
    ? t("resultNoExpenses")
    : alreadyFI
      ? t("resultAlready")
      : reachable
        ? t("resultReachable", { year: fireYear })
        : t("resultUnreachable", { years: MAX_YEARS });

  const subline = !hasExpenses
    ? t("resultNoExpensesHint")
    : alreadyFI || !reachable
      ? null
      : t("yearsAway", { years: yearsToFire ?? 0 });

  return (
    <div className={isCompact ? "space-y-3" : "space-y-4 lg:space-y-6"}>
      {/* Header row: subtitle + value lens */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <SegmentedControl
            size="sm"
            value={lens}
            onValueChange={(v) => setLens(v as Lens)}
            options={[
              { value: "nominal", label: t("lensNominal") },
              { value: "real", label: t("lensReal") },
            ]}
          />
          <p className="text-xs text-muted-foreground sm:text-right">
            {t(lens === "real" ? "lensHintReal" : "lensHintNominal")}
          </p>
        </div>
      </div>

      {/* Verdict band — the projection's headline answer. Full width so it owns
          the top of the page, above the controls + chart cockpit below. */}
      <Card className="rounded-2xl py-5 sm:py-6">
        <CardContent className="grid gap-6 px-5 sm:px-6 lg:grid-cols-[1.5fr_1fr] lg:items-stretch">
          <div className="space-y-3">
            {hasExpenses && reachable && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                <Sparkles className="h-3 w-3" />
                {t("onTrackLabel")}
              </span>
            )}
            <h2 className="text-2xl font-semibold tracking-tight text-balance lg:text-3xl">
              {headline}
            </h2>
            {subline && <p className="text-sm text-muted-foreground">{subline}</p>}

            {hasExpenses && (
              <div className="space-y-2 pt-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full origin-left rounded-full bg-primary transition-transform duration-700"
                    style={{
                      transform: `scaleX(${Math.max(0, Math.min(progressPct, 100)) / 100})`,
                      transitionTimingFunction: "var(--ease-out-expo)",
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    {mask(formatCurrency(latestNetWorth, baseCurrency, { compact: true, locale }))}
                  </span>
                  <span className="font-medium text-foreground tabular-nums">
                    {formatNumber(progressPct, progressPct >= 10 ? 0 : 1)}%
                  </span>
                  <span className="tabular-nums">
                    {mask(formatCurrency(fireNumber, baseCurrency, { compact: true, locale }))}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col justify-center lg:border-l lg:border-border/60 lg:pl-6">
            <p className="text-xs font-medium text-muted-foreground">
              {t("projectedPortfolio")}
              <span className="ml-1 tabular-nums">{t("projectedBy", { year: horizonYear })}</span>
            </p>
            <p className="mt-1.5 text-xl font-semibold tracking-tight tabular-nums lg:text-2xl">
              <ProjectedAmount
                amount={projectedValue}
                currency={baseCurrency}
                privacyMode={privacyMode}
              />
            </p>
            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
              {mask(
                t("fromToday", {
                  amount: formatCurrency(latestNetWorth, baseCurrency, { compact: true, locale }),
                }),
              )}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Cockpit: assumptions rail + projection chart side by side */}
      <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start lg:gap-6">
        {/* Assumptions rail */}
        <aside
          aria-label={t("assumptions")}
          className="order-last lg:order-none lg:sticky lg:top-6"
        >
          <Card>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold tracking-tight">{t("assumptions")}</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  mobileTouch
                  className="-my-2 -mr-2 text-muted-foreground"
                  onClick={restoreDefaults}
                >
                  {t("restoreDefaults")}
                </Button>
              </div>
              <div className="space-y-5">
                <NumberInput
                  key={`expenses-${resetCount}`}
                  label={t("annualExpenses")}
                  value={expenses.overridden ? annualExpenses : null}
                  onChange={expenses.onChange}
                  prefix={getCurrencySymbol(baseCurrency)}
                />
                <NumberInput
                  key={`savings-${resetCount}`}
                  label={t("annualSavings")}
                  hint={
                    savings.overridden
                      ? t("restoreSavingsHint")
                      : trailing12mSavings > 0
                        ? t("annualSavingsHint")
                        : t("savingsInflationHint")
                  }
                  value={savings.overridden || annualSavings > 0 ? annualSavings : null}
                  onChange={savings.onChange}
                  prefix={getCurrencySymbol(baseCurrency)}
                />
                <SliderField
                  label={t("expectedReturn")}
                  value={expectedReturn}
                  onChange={returnRate.onChange}
                  {...returnRate.slider}
                  suffix="%"
                />
                <SliderField
                  label={t("inflationRate")}
                  hint={t("inflationRateHint")}
                  value={inflation}
                  onChange={inflationRate.onChange}
                  {...inflationRate.slider}
                  suffix="%"
                />
                <SliderField
                  label={t("withdrawalRate")}
                  hint={t("withdrawalRateHint")}
                  value={withdrawalRate}
                  onChange={withdrawal.onChange}
                  {...withdrawal.slider}
                  suffix="%"
                />
              </div>
            </CardContent>
          </Card>
        </aside>

        {/* Chart — fills the workspace column beside the rail */}
        <Card className="min-w-0">
          <CardContent className="space-y-4">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold tracking-tight">{t("chart")}</h2>
              <p className="hidden text-xs text-muted-foreground sm:block">
                {t(
                  annualSnapshots.length === 0
                    ? "chartSubtitleNone"
                    : annualSnapshots.length === 1
                      ? "chartSubtitleSingle"
                      : "chartSubtitle",
                )}
              </p>
            </div>
            <LazyProjectionChart
              data={chartData}
              fireNumber={fireNumber}
              fireYear={fireYear}
              baseCurrency={baseCurrency}
              lens={lens}
              height={420}
            />
          </CardContent>
        </Card>
      </div>

      {/* Milestones (full width, below the cockpit on desktop; after inputs on mobile) */}
      {milestones.length > 0 && (
        <Card>
          <CardContent className="space-y-5">
            <div>
              <h2 className="text-sm font-semibold tracking-tight">{t("milestonesTitle")}</h2>
              <p className="text-xs text-muted-foreground">{t("milestonesSubtitle")}</p>
            </div>
            <MilestoneTimeline milestones={milestones} t={t} />
          </CardContent>
        </Card>
      )}

      {/* Collapsible guide */}
      <Card className="border-border/50 bg-muted/30">
        <button
          type="button"
          onClick={toggleGuide}
          className="flex w-full items-center justify-between px-6 py-4 text-left"
          aria-expanded={guideOpen}
        >
          <span className="text-base font-semibold">{t("howItWorks")}</span>
          <ChevronDown
            className={`h-4 w-4 text-muted-foreground transition-transform duration-200 ${guideOpen ? "rotate-180" : ""}`}
          />
        </button>

        {guideOpen && (
          <CardContent className="space-y-6 pt-0">
            <div className="grid gap-6 sm:grid-cols-3">
              {[
                { num: "1", title: t("step1Title"), desc: t("step1Desc") },
                { num: "2", title: t("step2Title"), desc: t("step2Desc") },
                { num: "3", title: t("step3Title"), desc: t("step3Desc") },
              ].map((step) => (
                <div key={step.num} className="flex gap-3">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                    {step.num}
                  </span>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">{step.title}</p>
                    <p className="text-sm leading-relaxed text-muted-foreground">{step.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-3 rounded-lg bg-primary/8 px-4 py-4">
              <p className="text-sm font-semibold text-foreground">{t("fireRuleTitle")}</p>
              <p className="text-sm leading-relaxed text-muted-foreground">{t("fireRuleBody")}</p>
              <p className="inline-block rounded bg-background/60 px-3 py-2 font-mono text-sm font-medium text-foreground">
                {t("fireRuleExample")}
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t("fireRuleFootnote")}
              </p>
            </div>
          </CardContent>
        )}
      </Card>
    </div>
  );
}
