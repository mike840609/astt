"use client";

import { useFormatter, useTranslations } from "next-intl";
import { formatCurrency, formatPrice, formatQuantity } from "@/lib/currencies";
import { cn } from "@/lib/utils";
import type { HoldingWithPrice } from "./holding-row";

function tone(value: number) {
  if (value > 0) return "text-[var(--gain-ink)]";
  return value < 0 ? "text-[var(--loss-ink)]" : "text-muted-foreground";
}

function useSignedPercent() {
  const format = useFormatter();
  return (ratio: number) =>
    format.number(ratio, {
      style: "percent",
      signDisplay: "exceptZero",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
}

/** Change since the previous close (24 hours for some crypto), signed. */
export function DayChange({
  holding,
  className,
}: {
  holding: Pick<HoldingWithPrice, "dayChange">;
  className?: string;
}) {
  const percent = useSignedPercent();
  const change = holding.dayChange;
  if (change === null) return <span className={className}>—</span>;
  // Round first, so that "0.00%" is never coloured.
  return <span className={cn(tone(Math.round(change * 1e4)), className)}>{percent(change)}</span>;
}

export function AverageCost({ holding }: { holding: HoldingWithPrice }) {
  const t = useTranslations("accountDetail");
  return t("averageCost", {
    price: holding.cost ? formatPrice(holding.cost.average, holding.currency || "USD") : "—",
  });
}

/** Unrealized gain as amount and percent; says so when only part of the shares has a cost. */
export function HoldingGain({ holding, inline }: { holding: HoldingWithPrice; inline?: boolean }) {
  const t = useTranslations("accountDetail");
  const percent = useSignedPercent();
  const { gain, cost, assetType } = holding;
  if (!gain || !cost) return "—";
  const amount = formatCurrency(Math.abs(gain.amount), holding.currency || "USD");
  const sign = gain.amount > 0 ? "+" : gain.amount < 0 ? "-" : "";
  const ratio = percent(gain.ratio);
  return (
    <>
      <span className={cn("whitespace-nowrap", tone(gain.amount), !inline && "block font-medium")}>
        {sign}
        {amount}
        {inline && ` (${ratio})`}
      </span>
      {!inline && <span className={cn("block text-xs", tone(gain.amount))}>{ratio}</span>}
      {cost.quantity < holding.quantity && (
        <span className="block whitespace-nowrap text-xs text-muted-foreground">
          {t("gainPartial", {
            known: formatQuantity(cost.quantity, assetType),
            total: formatQuantity(holding.quantity, assetType),
          })}
        </span>
      )}
    </>
  );
}
