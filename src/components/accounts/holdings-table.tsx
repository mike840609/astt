"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCommandTarget } from "@/hooks/use-command-target";
import { Fragment, useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { ChevronRight, MoreHorizontal } from "lucide-react";
import { formatCurrency, formatPrice, formatQuantity } from "@/lib/currencies";
import { getOptionDisplay, type HoldingGroupItem } from "@/lib/options";
import { useOptionLabels } from "./use-option-labels";
import { useTranslations } from "next-intl";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { useDensity } from "@/components/layout/density-context";
import { AverageCost, DayChange, HoldingGain } from "./holding-performance";
import type { HoldingWithPrice } from "./holding-row";

const HIDDEN = "***";

export type HoldingSortField =
  | "symbol"
  | "name"
  | "assetType"
  | "currency"
  | "quantity"
  | "currentPrice"
  | "marketValue"
  | "gain"
  | "percentage";

interface HoldingsTableProps {
  items: HoldingGroupItem<HoldingWithPrice>[];
  collapsedGroups: Set<string>;
  onToggleGroup: (underlying: string) => void;
  totalValue: number;
  accountCurrency: string;
  sortField: HoldingSortField;
  sortDirection: "asc" | "desc";
  onSort: (field: HoldingSortField) => void;
  onEdit: (holding: HoldingWithPrice) => void;
  onSell: (holding: HoldingWithPrice) => void;
  onDelete: (holdingId: string) => void;
}

interface Column {
  field: HoldingSortField | null;
  /** Key under the `accountDetail` i18n namespace; null for the actions column. */
  labelKey: string | null;
  align: "left" | "right";
  className?: string;
}

const COLUMNS: Column[] = [
  { field: "symbol", labelKey: "colSymbol", align: "left" },
  { field: "name", labelKey: "colName", align: "left" },
  {
    field: "assetType",
    labelKey: "colType",
    align: "left",
    className: "hidden @min-[52rem]/account:table-cell",
  },
  { field: "quantity", labelKey: "colQty", align: "right", className: "hidden lg:table-cell" },
  { field: "currentPrice", labelKey: "colPrice", align: "right" },
  { field: "marketValue", labelKey: "colValue", align: "right" },
  { field: "gain", labelKey: "colGain", align: "right" },
  { field: "percentage", labelKey: "colPercentage", align: "right" },
  { field: null, labelKey: null, align: "right" },
];

export function HoldingsTable({
  items,
  collapsedGroups,
  onToggleGroup,
  totalValue,
  accountCurrency,
  sortField,
  sortDirection,
  onSort,
  onEdit,
  onSell,
  onDelete,
}: HoldingsTableProps) {
  const target = useCommandTarget("holding");
  const group =
    target &&
    items.find(
      (item) => item.kind === "group" && item.holdings.some((h) => "holding-" + h.id === target),
    );
  const collapsed =
    group && group.kind === "group" && collapsedGroups.has(group.underlying)
      ? group.underlying
      : null;
  useEffect(() => {
    if (collapsed) onToggleGroup(collapsed);
  }, [collapsed, onToggleGroup]);
  const t = useTranslations();
  const optionLabels = useOptionLabels();
  const { privacyMode } = usePrivacyMode();
  const { density } = useDensity();
  const isCompact = density === "compact";
  const tdPy = isCompact ? "py-2" : "py-3";

  function renderValue(value: number | null) {
    if (privacyMode) return HIDDEN;
    return value !== null ? formatCurrency(value, accountCurrency) : "—";
  }

  function renderWeight(value: number | null) {
    const weight = value !== null && totalValue > 0 ? (value / totalValue) * 100 : null;
    return (
      <div className="flex flex-col items-end gap-1">
        <span className="tabular-nums text-muted-foreground classic:text-xs">
          {privacyMode ? "—" : weight !== null ? `${weight.toFixed(1)}%` : "—"}
        </span>
        {!privacyMode && weight !== null && (
          <div className="hidden classic:block w-14 h-1 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full"
              style={{ width: `${Math.min(weight, 100)}%` }}
            />
          </div>
        )}
      </div>
    );
  }

  function renderHoldingRow(h: HoldingWithPrice, nested: boolean) {
    const optionDisplay = getOptionDisplay(h, optionLabels);
    const symbolLabel = optionDisplay ? optionDisplay.short : h.symbol;
    const nameLabel = optionDisplay ? optionDisplay.long : h.name;

    return (
      <tr
        key={h.id}
        id={`holding-${h.id}`}
        tabIndex={-1}
        className="focus:bg-muted focus:outline-1 focus:outline-ring hover:bg-muted/40 transition-colors group"
      >
        <td
          className={`${nested ? "pl-9 pr-3" : "px-3"} ${tdPy} font-mono font-semibold whitespace-nowrap`}
          title={optionDisplay?.occ}
        >
          {symbolLabel}
        </td>
        <td className={`px-3 ${tdPy} text-muted-foreground w-full`}>
          {/* 5rem sets the column's minimum; the name then fills what the numbers leave. */}
          <span className="block w-20 min-w-full truncate" title={nameLabel}>
            {nameLabel}
          </span>
        </td>
        <td className={`px-3 ${tdPy} hidden @min-[52rem]/account:table-cell`}>
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 rounded-sm">
            {t(`holdingSearch.assetType.${h.assetType}`)}
          </Badge>
        </td>
        <td
          className={`px-3 ${tdPy} text-right tabular-nums text-muted-foreground hidden lg:table-cell`}
        >
          {privacyMode ? HIDDEN : formatQuantity(h.quantity, h.assetType)}
          {!privacyMode && (
            <span className="block whitespace-nowrap text-xs">
              <AverageCost holding={h} />
            </span>
          )}
        </td>
        <td className={`px-3 ${tdPy} text-right tabular-nums text-muted-foreground`}>
          {privacyMode
            ? HIDDEN
            : h.currentPrice !== null
              ? formatPrice(h.currentPrice, h.currentPriceCurrency || h.currency || "USD")
              : "—"}
          {!privacyMode && (
            <span
              className="block text-xs"
              title={t(
                h.assetType === "CRYPTO"
                  ? "accountDetail.dayChangeHintCrypto"
                  : "accountDetail.dayChangeHint",
              )}
            >
              <span className="sr-only">{t("accountDetail.dayChange")} </span>
              <DayChange holding={h} />
            </span>
          )}
        </td>
        <td className={`px-3 ${tdPy} text-right tabular-nums font-medium`}>
          {renderValue(h.marketValue)}
        </td>
        <td className={`px-3 ${tdPy} text-right tabular-nums text-muted-foreground`}>
          {privacyMode ? HIDDEN : <HoldingGain holding={h} />}
        </td>
        <td className={`px-3 ${tdPy} text-right`}>{renderWeight(h.marketValue)}</td>
        <td className={`px-2 ${tdPy} text-right`}>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("common.holdingActionsFor", { name: symbolLabel })}
              className="touch-target inline-flex items-center justify-center rounded-md h-7 w-7 text-muted-foreground hover:bg-accent hover:text-accent-foreground opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:opacity-100"
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => onSell(h)}>{t("sellHolding.sell")}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onEdit(h)}>{t("common.edit")}</DropdownMenuItem>
              <DropdownMenuItem className="text-destructive" onClick={() => onDelete(h.id)}>
                {t("common.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </td>
      </tr>
    );
  }

  return (
    <div className="list-panel overflow-x-auto">
      {/* Tighter cells below 52rem, so that everyday amounts fit without scrolling. */}
      <table className="w-full text-sm @max-[52rem]/account:[&_:is(td,th):not(:first-child)]:px-2">
        <thead className="sticky top-0 bg-background border-b border-border/40 classic:bg-muted/70 classic:backdrop-blur-sm">
          <tr>
            {COLUMNS.map((col, i) => {
              const isSorted = !!col.field && sortField === col.field;
              const label = col.labelKey ? t(`accountDetail.${col.labelKey}`) : "";
              const srOnly = col.labelKey ? null : t("common.actions");
              return (
                <th
                  key={i}
                  scope="col"
                  aria-sort={
                    isSorted ? (sortDirection === "asc" ? "ascending" : "descending") : undefined
                  }
                  className={`px-3 py-2.5 text-xs font-medium text-muted-foreground whitespace-nowrap ${
                    col.align === "right" ? "text-right" : "text-left"
                  } ${col.className ?? ""}`}
                >
                  {col.field ? (
                    <button
                      type="button"
                      onClick={() => onSort(col.field!)}
                      className={`touch-target inline-flex items-center gap-1 select-none rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        col.align === "right" ? "flex-row-reverse" : ""
                      } ${isSorted ? "text-foreground" : ""}`}
                    >
                      <span>{label}</span>
                      {isSorted && (
                        <span aria-hidden="true">{sortDirection === "asc" ? "↑" : "↓"}</span>
                      )}
                    </button>
                  ) : (
                    label || <span className="sr-only">{srOnly}</span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="[&>tr+tr]:border-t [&>tr+tr]:border-border/40">
          {items.map((item) => {
            if (item.kind === "single") return renderHoldingRow(item.holding, false);
            const expanded = !collapsedGroups.has(item.underlying);
            return (
              <Fragment key={`group:${item.underlying}`}>
                <tr className="classic:bg-muted/20">
                  <td className={`px-3 ${tdPy} font-mono font-semibold whitespace-nowrap`}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => onToggleGroup(item.underlying)}
                      className="touch-target inline-flex items-center gap-1 -ml-1 rounded-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <ChevronRight
                        className={`h-4 w-4 text-muted-foreground transition-transform ${expanded ? "rotate-90" : ""}`}
                        aria-hidden="true"
                      />
                      {item.underlying}
                    </button>
                  </td>
                  <td className={`px-3 ${tdPy} text-muted-foreground`}>
                    {t("accountDetail.groupPositions", { count: item.holdings.length })}
                  </td>
                  <td className="hidden @min-[52rem]/account:table-cell" />
                  <td className="hidden lg:table-cell" />
                  <td />
                  <td className={`px-3 ${tdPy} text-right tabular-nums font-semibold`}>
                    {renderValue(item.marketValue)}
                  </td>
                  <td />
                  <td className={`px-3 ${tdPy} text-right`}>{renderWeight(item.marketValue)}</td>
                  <td />
                </tr>
                {expanded && item.holdings.map((h) => renderHoldingRow(h, true))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
