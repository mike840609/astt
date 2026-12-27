"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, Plus, TrendingDown, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { cn, daysBetweenDates, localToday } from "@/lib/utils";
import type { SerializedTrackedStock } from "@/lib/services/stock-watch-service";

const HIDDEN = "***";
const PREVIEW_LIMIT = 3;

function HeaderLink({
  href,
  children,
  ariaLabel,
  className,
}: {
  href: string;
  children: React.ReactNode;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      className={cn(
        "touch-target flex shrink-0 items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      {children}
      <ArrowRight className="h-3 w-3" aria-hidden="true" />
    </Link>
  );
}

function useMarketFormatters() {
  const locale = useLocale();
  const { privacyMode } = usePrivacyMode();

  return {
    percent(value: number | null) {
      if (privacyMode) return HIDDEN;
      if (value === null) return null;
      return new Intl.NumberFormat(locale, {
        style: "percent",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value / 100);
    },
  };
}

function WatchlistRow({ stock }: { stock: SerializedTrackedStock }) {
  const t = useTranslations("stocks");
  const format = useMarketFormatters();
  const changePercent = format.percent(stock.changePercent);
  const isGain = (stock.change ?? stock.changePercent ?? 0) >= 0;
  const DirectionIcon = isGain ? TrendingUp : TrendingDown;

  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setToday(localToday()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const recordPeriodDays = today ? daysBetweenDates(stock.recordDate, today) : null;
  const recordPeriodLabel =
    recordPeriodDays !== null ? t("recordPeriod", { days: recordPeriodDays }) : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-border py-2.5 first:border-t-0">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="truncate text-sm font-medium">{stock.symbol}</span>
          <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
            {stock.currency}
          </Badge>
        </div>
        <p className="mt-1 truncate text-xs leading-4 text-muted-foreground">{stock.name}</p>
      </div>

      <div className="min-w-0 flex shrink-0 flex-col items-end">
        <div>
          {stock.changePercent !== null ? (
            <span
              className={cn(
                "inline-flex items-center gap-1 text-sm font-medium tabular-nums leading-none classic:rounded-full classic:px-2 classic:py-1",
                isGain
                  ? "text-[var(--gain-ink)] classic:bg-[var(--gain)]/15"
                  : "text-[var(--loss-ink)] classic:bg-[var(--loss)]/15",
              )}
            >
              <DirectionIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
              {changePercent}
            </span>
          ) : (
            <span className="font-mono text-sm font-semibold tabular-nums text-muted-foreground">
              {t("unavailable")}
            </span>
          )}
        </div>
        <p className="mt-1 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          <span className="@max-[16rem]:sr-only">{recordPeriodLabel ?? t("unavailable")}</span>
          <span
            aria-hidden
            className="hidden @max-[16rem]:inline"
            title={recordPeriodLabel ?? undefined}
          >
            {recordPeriodDays === null
              ? t("unavailable")
              : t("recordPeriodShort", { days: recordPeriodDays })}
          </span>
        </p>
      </div>
    </div>
  );
}

export function WatchlistCard({ stocks }: { stocks: SerializedTrackedStock[] }) {
  const t = useTranslations("stocks");
  const previewStocks = stocks.slice(0, PREVIEW_LIMIT);

  return (
    <Card className="gap-2">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="truncate">{t("title")}</CardTitle>
          {/* Mobile keeps the watchlist in the Plan hub (/goals). Linking there
              directly skips the /stocks redirect, whose viewport prefetch the
              browser blocked; a display:none link is never prefetched. */}
          <HeaderLink href="/goals" ariaLabel={t("viewAllAria")} className="md:hidden">
            {t("viewAll")}
          </HeaderLink>
          <HeaderLink href="/stocks" ariaLabel={t("viewAllAria")} className="hidden md:flex">
            {t("viewAll")}
          </HeaderLink>
        </div>
      </CardHeader>

      <CardContent className="@container pt-0">
        {previewStocks.length > 0 ? (
          <div>
            {previewStocks.map((stock) => (
              <WatchlistRow key={stock.id} stock={stock} />
            ))}
            {stocks.length > PREVIEW_LIMIT && (
              <p className="mt-3 border-t border-border/40 pt-3 text-xs text-muted-foreground">
                {t("dashboardPreviewCount", {
                  shown: PREVIEW_LIMIT,
                  count: stocks.length,
                })}
              </p>
            )}
          </div>
        ) : (
          <div className="rounded-lg bg-muted/30 p-3">
            <div className="flex items-start gap-2">
              <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-medium">{t("dashboardEmptyTitle")}</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {t("dashboardEmptyBody")}
                </p>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
