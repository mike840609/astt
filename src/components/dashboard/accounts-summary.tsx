"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useDensity } from "@/components/layout/density-context";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { formatCurrency } from "@/lib/currencies";
import type { NetWorthSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ACCOUNT_CHANGE_DAYS, type AccountChanges } from "./account-changes";
import { FitCurrency } from "./net-worth-card";

const HIDDEN = "***";

type SortField = "name" | "category" | "change" | "percentage" | "value";
type SortOrder = "asc" | "desc";
type Account = NetWorthSummary["accounts"][number];

function groupShare(account: Account, summary: NetWorthSummary) {
  const total = account.type === "ASSET" ? summary.totalAssets : summary.totalLiabilities;
  return total > 0 ? (account.totalValueInBaseCurrency / total) * 100 : 0;
}

/** Debts are subtracted from net worth, so they read as negative amounts. */
function signedValue(account: Account) {
  const value = account.totalValueInBaseCurrency;
  return account.type === "LIABILITY" && value !== 0 ? -value : value;
}

function changeColor(value: number) {
  if (Math.abs(value) < 0.5) return "text-muted-foreground";
  return value > 0 ? "text-[var(--gain-ink)]" : "text-[var(--loss-ink)]";
}

export function AccountsSummary({
  summary,
  changes,
}: {
  summary: NetWorthSummary;
  /** Null when the history is shorter than the period; the column is left out. */
  changes: AccountChanges | null;
}) {
  const [sortField, setSortField] = useState<SortField>("value");
  const [sortDirection, setSortDirection] = useState<SortOrder>("desc");
  const t = useTranslations();
  const { privacyMode } = usePrivacyMode();
  const { density } = useDensity();
  const isCompact = density === "compact";
  const showList = useIsMobile(768);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection(field === "name" || field === "category" ? "asc" : "desc");
    }
  };

  const groups = useMemo(() => {
    const label = ({ category }: Account) =>
      t(`categories.${category}`, { defaultValue: category });
    const compare = (a: Account, b: Account) => {
      if (sortField === "name") return a.name.localeCompare(b.name);
      if (sortField === "category") return label(a).localeCompare(label(b));
      if (sortField === "change") return (changes?.[a.id] ?? 0) - (changes?.[b.id] ?? 0);
      return a.totalValueInBaseCurrency - b.totalValueInBaseCurrency;
    };
    const direction = sortDirection === "asc" ? 1 : -1;
    return (["ASSET", "LIABILITY"] as const)
      .map((type) => ({
        type,
        accounts: summary.accounts
          .filter((account) => account.type === type)
          .sort((a, b) => direction * compare(a, b)),
      }))
      .filter(({ accounts }) => accounts.length > 0);
  }, [summary.accounts, changes, sortField, sortDirection, t]);

  const title = t("accountsSummary.title");
  const labels: Record<SortField, string> = {
    name: t("accountsSummary.colAccount"),
    category: t("accountsSummary.colCategory"),
    change: t("accountsSummary.colChange", { days: ACCOUNT_CHANGE_DAYS }),
    percentage: t("accountsSummary.colShare"),
    value: t("accountsSummary.colValue", { currency: summary.baseCurrency }),
  };
  const categoryOf = (account: Account) =>
    t(`categories.${account.category}`, { defaultValue: account.category });
  const totalChange = (accounts: Account[]) =>
    accounts.reduce((sum, { id }) => sum + (changes?.[id] ?? 0), 0);

  const money = (amount: number) => (
    <FitCurrency
      className="relative truncate"
      amount={Math.abs(amount) < 0.5 ? 0 : amount}
      currency={summary.baseCurrency}
      privacy={privacyMode}
    />
  );
  const change = (amount: number) => (
    <span className={privacyMode ? "text-muted-foreground" : changeColor(amount)}>
      {privacyMode
        ? HIDDEN
        : (amount >= 0.5 ? "+" : "") +
          formatCurrency(Math.abs(amount) < 0.5 ? 0 : amount, summary.baseCurrency)}
    </span>
  );
  const share = (account: Account) =>
    privacyMode ? HIDDEN : `${groupShare(account, summary).toFixed(1)}%`;

  const totalOf = (type: Account["type"]) =>
    type === "ASSET"
      ? { label: t("accountsSummary.totalAssets"), value: summary.totalAssets }
      : { label: t("accountsSummary.totalLiabilities"), value: -summary.totalLiabilities };

  if (showList) {
    return (
      <Card className="gap-0 pt-3 pb-0">
        <CardHeader className="pb-1">
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent>
          {groups.map(({ type, accounts }) => (
            <div key={type} className="group">
              <ul>
                {accounts.map((account) => (
                  <li key={account.id} className="border-b border-border">
                    <Link
                      href={`/accounts/${account.id}`}
                      prefetch={false}
                      transitionTypes={["nav-forward"]}
                      className={cn(
                        "flex items-center justify-between gap-3 rounded-sm active:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring",
                        isCompact ? "min-h-12 py-1.5" : "min-h-14 py-2.5",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-base">{account.name}</span>
                        <span className="block text-[13px] text-muted-foreground">
                          {categoryOf(account)} · {share(account)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        <span className="block text-base">
                          {privacyMode
                            ? HIDDEN
                            : formatCurrency(signedValue(account), summary.baseCurrency)}
                        </span>
                        {changes && (
                          <span className="block text-[13px]">
                            <span className="sr-only">{labels.change} </span>
                            {change(changes[account.id])}
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="flex justify-between gap-3 border-b border-rule py-2.5 text-[15px] font-semibold group-last:border-b-0">
                <span>{totalOf(type).label}</span>
                <span className="tabular-nums">
                  {privacyMode ? HIDDEN : formatCurrency(totalOf(type).value, summary.baseCurrency)}
                </span>
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
    );
  }

  const Direction = sortDirection === "asc" ? ArrowUp : ArrowDown;
  // Beside an expanded sidebar on a tablet the amounts need the room.
  const wideOnly = "@max-[40rem]/accounts:hidden";
  const columns: { field: SortField; width: string; numeric: boolean }[] = [
    { field: "name", width: "", numeric: false },
    { field: "category", width: `w-[16%] ${wideOnly}`, numeric: false },
    ...(changes ? [{ field: "change" as const, width: "w-[18%]", numeric: true }] : []),
    { field: "percentage", width: "w-[12%] @max-[40rem]/accounts:w-18", numeric: true },
    { field: "value", width: "w-[20%] @max-[40rem]/accounts:w-32", numeric: true },
  ];
  const cell = "border-b border-border text-right";
  const rowHeight = isCompact ? "h-9" : "h-12";

  return (
    <Card className="@container/accounts gap-1 pt-3 pb-0 classic:pb-4">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <table
          aria-label={title}
          className="w-full table-fixed border-separate border-spacing-0 text-left text-[15px] tabular-nums"
        >
          <thead>
            <tr>
              {columns.map(({ field, width, numeric }) => {
                const selected = sortField === field;
                return (
                  <th
                    key={field}
                    scope="col"
                    aria-sort={
                      selected ? (sortDirection === "asc" ? "ascending" : "descending") : undefined
                    }
                    className={cn("border-b border-border font-normal", width)}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(field)}
                      className={cn(
                        "flex h-9 w-full cursor-pointer items-center gap-1 rounded-sm text-[13px] whitespace-nowrap hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                        selected ? "text-foreground" : "text-muted-foreground",
                        numeric && "justify-end",
                      )}
                    >
                      {labels[field]}
                      {selected && <Direction aria-hidden className="size-3.5 shrink-0" />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          {groups.map(({ type, accounts }) => {
            const total = totalOf(type);
            return (
              <tbody key={type}>
                {accounts.map((account) => (
                  <tr
                    key={account.id}
                    className="group relative hover:bg-muted/50 focus-within:bg-muted/50"
                  >
                    <th
                      scope="row"
                      className={cn("border-b border-border pr-3 font-normal", rowHeight)}
                    >
                      <Link
                        href={`/accounts/${account.id}`}
                        prefetch={false}
                        transitionTypes={["nav-forward"]}
                        title={account.name}
                        className="block after:absolute after:inset-0 after:z-10 group-hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
                      >
                        <span className="block truncate">{account.name}</span>
                      </Link>
                    </th>
                    <td
                      className={cn(
                        "truncate border-b border-border pr-2 text-muted-foreground",
                        wideOnly,
                      )}
                    >
                      {categoryOf(account)}
                    </td>
                    {changes && <td className={cell}>{change(changes[account.id])}</td>}
                    <td className={cn(cell, "text-muted-foreground")}>{share(account)}</td>
                    <td className={cell}>{money(signedValue(account))}</td>
                  </tr>
                ))}
                <tr className="font-semibold [&>*]:border-b [&>*]:border-rule">
                  <th scope="row" className={cn("font-semibold", rowHeight)}>
                    {total.label}
                  </th>
                  <td className={wideOnly} />
                  {changes && <td className="text-right">{change(totalChange(accounts))}</td>}
                  <td />
                  <td className="text-right">{money(total.value)}</td>
                </tr>
              </tbody>
            );
          })}
          <tfoot>
            <tr className="text-base font-semibold [&>*]:border-b-[3px] [&>*]:border-double [&>*]:border-rule">
              <th scope="row" className={cn("font-semibold", rowHeight)}>
                {t("accountsSummary.netWorth")}
              </th>
              <td className={wideOnly} />
              {changes && <td className="text-right">{change(totalChange(summary.accounts))}</td>}
              <td />
              <td className="text-right">{money(summary.netWorth)}</td>
            </tr>
          </tfoot>
        </table>
      </CardContent>
    </Card>
  );
}
