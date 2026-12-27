"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { DetailPopover, DetailRow, TaiwanTime } from "./detail-popover";
import { Card } from "@/components/ui/card";
import { signedPct } from "@/lib/chart-formatters";
import { formatCurrency } from "@/lib/currencies";
import { useTranslations, useLocale } from "next-intl";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { RollingNumber } from "./rolling-number";
import type { NetWorthSummary } from "@/lib/types";

const HIDDEN = "***";

// Currency formatting rounds half away from zero but retains the sign of a rounded zero.
function unsignedIfZero(value: number, decimals: number) {
  return Math.abs(value) < 0.5 / 10 ** decimals ? 0 : value;
}

/**
 * Currency value that prefers the full number but falls back to the compact
 * form (e.g. $1.2M) when the full digits would overflow the available width.
 * An invisible, out-of-flow sibling holds the full string so its natural width
 * can be compared against the container without affecting layout.
 */
export function FitCurrency({
  amount,
  animate = false,
  prefix = "",
  maxDecimals = 0,
  currency,
  privacy,
  className,
}: {
  amount: number;
  animate?: boolean;
  prefix?: string;
  maxDecimals?: number;
  currency: string;
  privacy: boolean;
  className?: string;
}) {
  const locale = useLocale();
  const full = prefix + formatCurrency(amount, currency, { maxDecimals });
  const containerRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);

  useLayoutEffect(() => {
    if (privacy) return;
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;
    const check = () => setFits(measure.offsetWidth <= container.clientWidth);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(container);
    return () => ro.disconnect();
  }, [full, privacy]);

  return (
    <span
      ref={containerRef}
      className={`block ${className ?? ""}`}
      title={privacy ? undefined : full}
    >
      {privacy ? (
        HIDDEN
      ) : animate ? (
        <AnimatedTotal amount={amount} currency={currency} compact={!fits} />
      ) : fits ? (
        full
      ) : (
        prefix + formatCurrency(amount, currency, { compact: true, locale, maxDecimals })
      )}
      {!privacy && (
        <span
          ref={measureRef}
          aria-hidden
          className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap"
        >
          {full}
        </span>
      )}
    </span>
  );
}

// This client-only flag lasts until a full reload. Never persist the balance.
// Mount only after the privacy check; each animation frame updates just the text.
let shownOnMobile = false;

function AnimatedTotal({
  amount,
  currency,
  compact,
}: {
  amount: number;
  currency: string;
  compact: boolean;
}) {
  const mobile = useIsMobile();
  const locale = useLocale();
  const text = useRef<HTMLSpanElement>(null);

  // Next.js may restore the same hidden page. Layout effects reconnect in
  // that case even though the initial state and the DOM are preserved.
  useLayoutEffect(() => {
    if (!mobile) return;
    const returning = shownOnMobile;
    shownOnMobile = true;
    if (!returning || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const fade = text.current?.animate?.(
      { opacity: [0, 1] },
      { duration: 150, easing: "ease-out" },
    );
    return () => fade?.cancel();
  }, [mobile]);

  // After the privacy check, show the real total on the first mobile frame;
  // desktop rolls in from zero. Later changes roll only the digits that differ.
  return (
    <span ref={text}>
      <RollingNumber
        value={formatCurrency(amount, currency, { compact, locale: compact ? locale : undefined })}
        rollIn={!mobile}
      />
    </span>
  );
}

export function NetWorthCard({
  summary,
  previousNetWorth,
  previousSnapshotDate,
  snapshotCreatedAt,
  snapshotValue,
  secondaryCurrency,
  secondaryRate,
}: {
  summary: NetWorthSummary;
  previousNetWorth?: number;
  previousSnapshotDate?: string;
  snapshotCreatedAt?: string;
  snapshotValue?: number;
  secondaryCurrency?: string | null;
  secondaryRate?: number;
}) {
  const { totalAssets, totalLiabilities, netWorth, baseCurrency } = summary;
  const t = useTranslations("netWorthCard");
  const locale = useLocale();
  const { privacyMode } = usePrivacyMode();

  const rawDelta = previousNetWorth !== undefined ? netWorth - previousNetWorth : 0;
  const hasChange = previousNetWorth !== undefined && previousNetWorth !== 0;
  const pct = hasChange ? (rawDelta / Math.abs(previousNetWorth)) * 100 : 0;
  const pctLabel = signedPct(pct, 2);

  // Only treat the change as flat if both values round to zero. If the percentage
  // is still significant, show cents rather than a signed zero for the amount.
  const belowUnitPrecision = Math.abs(rawDelta) < 0.5;
  const flat = !hasChange || (belowUnitPrecision && Math.abs(pct) < 0.005);
  const deltaDecimals = belowUnitPrecision && !flat ? 2 : 0;
  const delta = unsignedIfZero(rawDelta, deltaDecimals);
  const deltaSign = delta > 0 ? "+" : "";
  const isPositive = rawDelta > 0;
  const deltaColor = flat
    ? "text-muted-foreground"
    : isPositive
      ? "text-[var(--gain-ink)]"
      : "text-[var(--loss-ink)]";
  const snapshotLabel = previousSnapshotDate
    ? new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(
        new Date(previousSnapshotDate),
      )
    : null;
  const meshClass = flat
    ? "hero-mesh-neutral"
    : isPositive
      ? "hero-mesh-positive"
      : "hero-mesh-negative";

  const adjustment =
    previousNetWorth !== undefined && snapshotValue !== undefined
      ? unsignedIfZero(previousNetWorth - snapshotValue, 2)
      : 0;
  const comparisonMoney = (value: number) => {
    const maxDecimals = adjustment !== 0 || Math.abs(value) < 0.5 ? 2 : deltaDecimals;
    return formatCurrency(unsignedIfZero(value, maxDecimals), baseCurrency, { maxDecimals });
  };
  const assetCount = summary.accounts.filter((a) => a.type === "ASSET").length;
  const liabilityCount = summary.accounts.filter((a) => a.type === "LIABILITY").length;
  const secondaryValue = (amount: number) => {
    if (!secondaryCurrency) return null;
    const styles = "relative truncate text-xs text-muted-foreground tabular-nums";
    return secondaryRate === undefined ? (
      <p className={styles}>{privacyMode ? HIDDEN : `— ${secondaryCurrency}`}</p>
    ) : (
      <FitCurrency
        amount={unsignedIfZero(amount * secondaryRate, 0)}
        currency={secondaryCurrency}
        privacy={privacyMode}
        className={styles}
      />
    );
  };

  // Assets minus liabilities equals net worth, set like the foot of a balance sheet.
  const lines = [
    { label: t("totalAssets"), amount: totalAssets, count: assetCount },
    { label: t("totalLiabilities"), amount: -totalLiabilities, count: liabilityCount },
  ];

  return (
    <Card
      data-testid="net-worth-card"
      className="relative min-w-0 gap-0 border-t-0! py-0 classic:px-5 classic:py-4 classic:shadow-sm"
    >
      <div
        aria-hidden
        className={`hidden classic:md:block ${privacyMode ? "hero-mesh-neutral" : meshClass}`}
      />
      <dl className="@container relative min-w-0">
        {lines.map(({ label, amount, count }) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-1.5 md:py-2">
            <dt className="shrink-0 text-[15px]">
              {label}
              <span className="sr-only"> {t("accountCount", { count })}</span>
            </dt>
            <dd className="relative min-w-0 flex-1 text-right">
              <FitCurrency
                amount={unsignedIfZero(amount, 0)}
                currency={baseCurrency}
                privacy={privacyMode}
                className="relative truncate text-[15px] tabular-nums"
              />
              {secondaryValue(amount)}
            </dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-x-4 border-t border-rule border-b-[3px] @max-[18rem]:flex-col @max-[18rem]:items-stretch [border-bottom-style:double] pt-3 pb-2.5">
          <dt className="shrink-0 text-[15px] font-semibold">
            {t("netWorth")} <span>{baseCurrency}</span>
          </dt>
          <dd data-testid="net-worth-total" className="relative min-w-0 flex-1 text-right">
            <FitCurrency
              amount={unsignedIfZero(netWorth, 0)}
              animate
              currency={baseCurrency}
              privacy={privacyMode}
              className="relative truncate text-[34px] leading-[1.15] font-semibold tracking-[-0.02em] whitespace-nowrap tabular-nums xl:text-[40px]"
            />
            {secondaryValue(netWorth)}
          </dd>
        </div>
      </dl>
      {hasChange && (
        <div className="relative mt-2.5 flex min-h-5 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
          <p className="text-muted-foreground">
            {snapshotLabel && t("sinceSnapshot", { date: snapshotLabel })}
          </p>
          {privacyMode ? (
            <div className="flex items-center gap-2 text-muted-foreground">
              <span>{HIDDEN}</span>
              <span>{HIDDEN}</span>
            </div>
          ) : (
            <DetailPopover
              id="delta"
              title={t("comparison")}
              className={`flex max-w-full items-center gap-2 font-medium tabular-nums ${deltaColor}`}
              trigger={
                <>
                  <FitCurrency
                    amount={delta}
                    maxDecimals={deltaDecimals}
                    currency={baseCurrency}
                    prefix={deltaSign}
                    privacy={privacyMode}
                    className="relative truncate"
                  />
                  <span className="shrink-0">{pctLabel}</span>
                </>
              }
            >
              <DetailRow label={t("snapshotTime")}>
                <TaiwanTime value={snapshotCreatedAt} />
              </DetailRow>
              <DetailRow label={t("snapshotValue")}>
                {comparisonMoney(snapshotValue ?? previousNetWorth)}
              </DetailRow>
              {adjustment !== 0 && (
                <>
                  <DetailRow label={t("adjustment")}>
                    {adjustment > 0 ? "+" : ""}
                    {comparisonMoney(adjustment)}
                  </DetailRow>
                  <DetailRow label={t("adjustedBaseline")}>
                    {comparisonMoney(previousNetWorth)}
                  </DetailRow>
                </>
              )}
              <DetailRow label={t("currentValue")}>{comparisonMoney(netWorth)}</DetailRow>
              <DetailRow separated label={t("difference")}>
                <span className={deltaColor}>
                  {deltaSign}
                  {formatCurrency(delta, baseCurrency, { maxDecimals: deltaDecimals })} ({pctLabel})
                </span>
              </DetailRow>
            </DetailPopover>
          )}
        </div>
      )}
    </Card>
  );
}
