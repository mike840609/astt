"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { useOptionLabels } from "@/components/accounts/use-option-labels";
import { getOptionDisplay } from "@/lib/options";
import type { ConcentrationResult } from "@/lib/services/analysis-service";
import { ShareList } from "./share-list";

export function ConcentrationCard({ top, hhi }: ConcentrationResult) {
  const t = useTranslations("concentration");
  const optionLabels = useOptionLabels();
  const { privacyMode } = usePrivacyMode();
  const level = hhi >= 0.25 ? "high" : hhi >= 0.15 ? "moderate" : "low";

  return (
    <Card data-testid="portfolio-concentration-row" className="gap-2">
      <CardHeader>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <CardTitle>{t("title")}</CardTitle>
          <span className="text-xs text-muted-foreground">{t(`level_${level}`)}</span>
        </div>
        <p className="text-xs text-muted-foreground">{t("subtitle")}</p>
      </CardHeader>
      <CardContent>
        <ShareList
          rows={top.map(({ key, label, pct, optionSymbol: symbol = "" }) => ({
            key,
            label:
              (symbol && getOptionDisplay({ symbol, assetType: "OPTION" }, optionLabels)?.long) ||
              label,
            share: privacyMode ? "***" : `${pct.toFixed(1)}%`,
          }))}
        />
      </CardContent>
    </Card>
  );
}
