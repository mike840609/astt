"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { formatCurrency } from "@/lib/currencies";
import type { NetWorthSummary } from "@/lib/types";
import { SummaryTitle } from "./dashboard-summary";
import { ShareList } from "./share-list";

const HIDDEN = "***";

function useShareRows(entries: { key: string; label: string; value: number }[], currency: string) {
  const { privacyMode } = usePrivacyMode();
  const positive = entries.filter(({ value }) => value > 0).sort((a, b) => b.value - a.value);
  const total = positive.reduce((sum, { value }) => sum + value, 0);
  return positive.map(({ key, label, value }) => ({
    key,
    label,
    value: privacyMode
      ? HIDDEN
      : formatCurrency(value, currency, { compact: value >= 1_000_000, maxDecimals: 0 }),
    share: privacyMode ? HIDDEN : `${((value / total) * 100).toFixed(1)}%`,
  }));
}

/** Assets by category. */
export function AllocationCard({ summary }: { summary: NetWorthSummary }) {
  const t = useTranslations();
  const byCategory = new Map<string, number>();
  for (const { type, category, totalValueInBaseCurrency: value } of summary.accounts) {
    if (type === "ASSET") byCategory.set(category, (byCategory.get(category) ?? 0) + value);
  }
  const rows = useShareRows(
    Array.from(byCategory, ([key, value]) => ({
      key,
      label: t(`categories.${key}`, { defaultValue: key }),
      value,
    })),
    summary.baseCurrency,
  );

  return (
    <Card className="gap-2">
      <CardHeader>
        <CardTitle>{t("allocationChart.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length > 0 ? (
          <ShareList rows={rows} />
        ) : (
          <p className="py-2 text-sm text-muted-foreground">{t("allocationChart.noAssets")}</p>
        )}
      </CardContent>
    </Card>
  );
}

/** Assets by currency. */
export function CurrencyExposureCard({ summary }: { summary: NetWorthSummary }) {
  const t = useTranslations("currencyExposure");
  const rows = useShareRows(
    summary.currencyExposure.map(({ currency, value }) => ({
      key: currency,
      label: currency,
      value,
    })),
    summary.baseCurrency,
  );

  return (
    <Card className="gap-2">
      <CardHeader>
        <SummaryTitle panel="currency">{t("title")}</SummaryTitle>
      </CardHeader>
      <CardContent>
        {rows.length > 0 ? (
          <ShareList rows={rows} />
        ) : (
          <p className="py-2 text-sm text-muted-foreground">{t("noExposure")}</p>
        )}
      </CardContent>
    </Card>
  );
}
