"use client";

import { useLocale, useTranslations } from "next-intl";
import { TaiwanTime } from "@/components/dashboard/detail-popover";
import type { SearchItem } from "@/lib/command-search";
import { formatPrice } from "@/lib/currencies";
import type { CommandPreview, CommandPreviews } from "@/lib/services/command-preview-service";

type Row = [label: string, value: string, tone?: string];

function PreviewDetails({ data }: { data: CommandPreview }) {
  const t = useTranslations("commandPalette");
  const locale = useLocale();
  const money = (value: string | null, currency = data.currency) =>
    value === null ? "—" : formatPrice(Number(value), currency, { locale });
  function change(label: string, value: string | null): Row {
    if (value === null) return [label, "—"];
    const ratio = Number(value);
    const percent = new Intl.NumberFormat(locale, {
      style: "percent",
      signDisplay: "exceptZero",
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
    }).format(ratio);
    return [
      label,
      percent,
      ratio > 0 ? "text-[var(--gain)]" : ratio < 0 ? "text-[var(--loss)]" : "",
    ];
  }

  let label: string;
  let value: string;
  let rows: Row[];
  switch (data.kind) {
    case "account":
      label = t("total");
      value = money(data.total);
      rows = [
        [t("cash"), money(data.cash)],
        [t("invested"), money(data.invested)],
        [t("positions"), String(data.count)],
      ];
      break;
    case "holding":
      label = t("marketValue");
      value = money(data.marketValue);
      rows = [
        [
          t("quantity"),
          new Intl.NumberFormat(locale, { maximumFractionDigits: 8 }).format(Number(data.quantity)),
        ],
      ];
      if (data.multiplier) rows.push([t("multiplier"), String(data.multiplier)]);
      rows.push(
        [t("avgCost"), money(data.averageCost, data.costCurrency)],
        [t("price"), money(data.price)],
        change(t("return"), data.returnRatio),
      );
      break;
    case "stock":
      label = t("price");
      value = money(data.price);
      rows = [
        [t("recordPrice"), money(data.recordPrice, data.recordCurrency)],
        change(t("vsRecord"), data.changeRatio),
      ];
      break;
    case "goal":
      label = t("goalProgress");
      value =
        data.progress === null
          ? "—"
          : new Intl.NumberFormat(locale, {
              style: "percent",
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            }).format(Number(data.progress));
      rows = [
        [t("goalCurrent"), money(data.current)],
        [t("goalTarget"), money(data.target)],
        [t("goalRemaining"), money(data.remaining)],
      ];
      break;
  }

  const time = data.kind === "holding" || data.kind === "stock" ? data.time : null;
  return (
    <>
      <div className="mt-4 border-b pb-3 [@media(max-height:560px)]:mt-2 [@media(max-height:560px)]:pb-2">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="mt-1 text-xl font-semibold [overflow-wrap:anywhere]">{value}</div>
        {data.kind === "goal" && data.progress !== null && (
          <progress
            aria-label={label}
            max={1}
            value={Number(data.progress)}
            className="mt-2 block h-1.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-muted accent-primary [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
          />
        )}
      </div>
      <dl className="mt-3 space-y-2 text-sm [@media(max-height:560px)]:space-y-1">
        {rows.map(([key, content, tone = ""]) => (
          <div key={key} className="flex justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">{key}</dt>
            <dd className={`min-w-0 text-right font-medium [overflow-wrap:anywhere] ${tone}`}>
              {content}
            </dd>
          </div>
        ))}
      </dl>
      {time && (
        <p className="mt-3 text-xs text-muted-foreground">
          {time.source === "quote" ? t("quotedAt") : t("syncedAt")} <TaiwanTime value={time.at} />{" "}
          UTC+8
        </p>
      )}
    </>
  );
}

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
  const data = previews?.[item.id];
  const context =
    data?.kind === "stock" ? t("watchlist") : data?.kind === "goal" ? t("goal") : item.context;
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
        {[context, data?.currency ?? item.detail].filter(Boolean).join(" · ")}
      </p>
      {data ? (
        <PreviewDetails data={data} />
      ) : (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{previews === undefined ? t("loadingPreview") : t("previewUnavailable")}</span>
          {retry}
        </div>
      )}
    </section>
  );
}
