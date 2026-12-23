"use client";

import { useId, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { taiwanCalendarDay } from "@/lib/app-day";
import { parseAmountInput } from "@/lib/amount-input";
import { formatCurrency } from "@/lib/currencies";
import { backfillPlan, EARLIEST_RECURRING_START } from "@/lib/recurring-schedule";
import { localToday } from "@/lib/utils";
import { formatRunDate } from "./recurring-utils";

/**
 * Null when the start date leaves nothing to ask. Counts on the server's
 * business day, but west of Taiwan the form's default start, today, can already
 * be yesterday there: that is not a start in the past to the user. Years before
 * 1970, which the API rejects, are ones like 0202 that a date input passes
 * through while 2025 is typed; walking the schedule from there is slow.
 */
export function currentBackfillPlan(rule: Parameters<typeof backfillPlan>[0]) {
  if (rule.startDate < EARLIEST_RECURRING_START || rule.startDate >= localToday()) return null;
  return backfillPlan(rule, taiwanCalendarDay(new Date()));
}

/** Asks what to do with the periods before today when a new rule starts in the past. */
export function RecurringBackfill({
  plan,
  amount,
  currency,
  atTodaysPrice = false,
  value,
  onChange,
}: {
  plan: NonNullable<ReturnType<typeof backfillPlan>>;
  /** Amount per period, as typed. */
  amount: string;
  currency: string;
  /** Investments: every past period is bought at the current price. */
  atTodaysPrice?: boolean;
  /** true: post the past periods; false: start with the next one. */
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const t = useTranslations("recurring");
  const locale = useLocale();
  const { privacyMode } = usePrivacyMode();
  const name = useId();
  const total = parseAmountInput(amount) * plan.count;

  const option = (post: boolean, label: string, detail: ReactNode) => (
    <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border border-border px-3 py-2 has-checked:border-primary has-focus-visible:ring-2 has-focus-visible:ring-ring">
      <input
        type="radio"
        name={name}
        checked={value === post}
        onChange={() => onChange(post)}
        className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
      />
      <span className="min-w-0 text-sm">
        {label}
        {detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
      </span>
    </label>
  );

  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">{t("backfillLegend")}</legend>
      {option(
        true,
        total > 0
          ? t("backfillPost", {
              count: plan.count,
              total: privacyMode ? "***" : formatCurrency(total, currency),
            })
          : t("backfillPostCount", { count: plan.count }),
        atTodaysPrice && t("backfillAtTodaysPrice"),
      )}
      {option(
        false,
        t("backfillNext"),
        plan.next
          ? t("backfillNextDate", { date: formatRunDate(plan.next, locale) })
          : t("backfillEnded"),
      )}
    </fieldset>
  );
}
