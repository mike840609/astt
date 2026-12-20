"use client";

import { useLocale, useTranslations } from "next-intl";
import type { SearchItem } from "@/lib/command-search";
import { formatPrice } from "@/lib/currencies";
import type { CommandPreviews } from "@/lib/services/command-preview-service";

export function CommandPortfolioPreview({
  item,
  previews,
  retry,
}: {
  retry: React.ReactNode;
  item: SearchItem;
  previews: CommandPreviews | null | undefined;
}) {
  const t = useTranslations("commandPalette");
  const locale = useLocale();
  const data = previews?.[item.id];
  const money = (value: string | null, currency: string) =>
    value === null ? "—" : formatPrice(Number(value), currency, { locale });
  const ratio =
    data?.kind === "holding" && data.returnRatio !== null ? Number(data.returnRatio) : null;
  const rows: [string, string, string?][] = !data
    ? []
    : data.kind === "account"
      ? [
          [t("cash"), money(data.cash, data.currency)],
          [t("invested"), money(data.invested, data.currency)],
          [t("positions"), String(data.count)],
        ]
      : [
          [
            t("quantity"),
            new Intl.NumberFormat(locale, { maximumFractionDigits: 8 }).format(
              Number(data.quantity),
            ),
          ],
          ...(data.multiplier
            ? [[t("multiplier"), String(data.multiplier)] as [string, string]]
            : []),
          [t("avgCost"), money(data.averageCost, data.costCurrency)],
          [t("price"), money(data.price, data.currency)],
          [
            t("return"),
            ratio === null
              ? "—"
              : new Intl.NumberFormat(locale, {
                  style: "percent",
                  signDisplay: "exceptZero",
                  maximumFractionDigits: 2,
                  minimumFractionDigits: 2,
                }).format(ratio),
            ratio ? (ratio > 0 ? "text-[var(--gain)]" : "text-[var(--loss)]") : "",
          ],
        ];
  return (
    <section
      aria-label={t("preview")}
      aria-live="polite"
      aria-atomic="true"
      className="min-w-0 overflow-y-auto overscroll-contain border-l bg-muted/15 px-5 py-4 tabular-nums [@media(max-height:560px)]:py-2"
    >
      <h3 className="text-base font-semibold [overflow-wrap:anywhere]">
        {item.symbol && <span className="mr-2 font-mono">{item.symbol}</span>}
        {item.label}
      </h3>
      <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {[item.context, data?.currency ?? item.detail].filter(Boolean).join(" · ")}
      </p>
      {data ? (
        <>
          <div className="mt-5 border-b pb-4 [@media(max-height:560px)]:mt-3 [@media(max-height:560px)]:pb-2">
            <div className="text-xs text-muted-foreground">
              {data.kind === "holding" ? t("marketValue") : t("total")}
            </div>
            <div className="mt-1 text-xl font-semibold [overflow-wrap:anywhere]">
              {money(data.kind === "holding" ? data.marketValue : data.total, data.currency)}
            </div>
          </div>
          <dl className="mt-3 space-y-2 text-sm">
            {rows.map(([label, value, tone = ""]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                <dd className={`min-w-0 text-right font-medium [overflow-wrap:anywhere] ${tone}`}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{previews === undefined ? t("loadingPreview") : t("previewUnavailable")}</span>
          {retry}
        </div>
      )}
    </section>
  );
}
