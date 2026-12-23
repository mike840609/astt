"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { CheckboxField } from "@/components/ui/checkbox-field";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { formatCurrency } from "@/lib/currencies";
import { previewTradeCash, type TradeInput } from "@/lib/trade-cash";
import type { SerializedAccountWithHoldings } from "@/lib/types";

const HIDDEN = "***";

/**
 * Paying for a purchase from the account's cash. Like an overdrawing withdrawal
 * (account-stat-cards.tsx), a purchase that leaves negative cash first shows a
 * warning and only posts on the second press.
 */
export function useCashPayment(
  account: Pick<SerializedAccountWithHoldings, "type" | "cashBalance" | "currency"> | undefined,
  rates: Record<string, number>,
) {
  const [checked, setChecked] = useState(false);
  // The balance the user was warned about, so changing the trade or the account
  // asks again.
  const [warnedBalance, setWarnedBalance] = useState<number | null>(null);
  // Debt accounts have no cash to pay from.
  const available = account?.type === "ASSET";
  const enabled = available && checked;

  function check(trade: TradeInput) {
    const cash = previewTradeCash(trade, account?.currency ?? "", rates);
    const left = cash.amount === null ? null : (account?.cashBalance ?? 0) - cash.amount;
    const overdraws = enabled && left !== null && left < 0;
    return {
      ...cash,
      left,
      blocked: enabled && cash.amount === null,
      confirming: overdraws && warnedBalance === left,
      needsWarning: overdraws && warnedBalance !== left,
    };
  }

  return {
    account,
    available,
    enabled,
    setChecked,
    check,
    /** True when the purchase may be posted; shows the warning otherwise. */
    confirm(trade: TradeInput) {
      const state = check(trade);
      if (state.needsWarning) setWarnedBalance(state.left);
      return !state.blocked && !state.needsWarning;
    },
    reset() {
      setChecked(false);
      setWarnedBalance(null);
    },
  };
}

export function PayFromCashField({
  payment,
  trade,
}: {
  payment: ReturnType<typeof useCashPayment>;
  trade: TradeInput;
}) {
  const t = useTranslations("quickAddHolding");
  const { privacyMode } = usePrivacyMode();
  const { account } = payment;
  if (!account || !payment.available) return null;

  const { amount, left, problem, confirming } = payment.check(trade);
  const money = (value: number) => (privacyMode ? HIDDEN : formatCurrency(value, account.currency));

  return (
    <div className="space-y-2">
      <CheckboxField
        label={t("payFromCash")}
        checked={payment.enabled}
        onCheckedChange={payment.setChecked}
      />
      {payment.enabled && (
        <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
          {problem === "noRate"
            ? t("payFromCashNoRate", { from: trade.currency, to: account.currency })
            : amount === null || left === null
              ? t("payFromCashNeedsPrice")
              : t("payFromCashPreview", { amount: money(amount), left: money(left) })}
        </p>
      )}
      {confirming && left !== null && (
        <p
          role="alert"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300"
        >
          {t("payFromCashWarning", { balance: money(left) })}
        </p>
      )}
    </div>
  );
}
