import Decimal from "decimal.js-light";
import type { NetWorthSummary } from "@/lib/types";

export const ACCOUNT_CHANGE_DAYS = 90;

export type AccountChanges = Record<string, number>;

/**
 * How much each account moved net worth since `baseline` (accountId → value in
 * base currency). A debt that grew counts as a decrease, and an account the
 * baseline does not hold counts in full, so the rows add up. Null without a
 * baseline: a shorter history must not pose as the full period.
 */
export function accountChanges(
  accounts: Pick<NetWorthSummary["accounts"][number], "id" | "type" | "totalValueInBaseCurrency">[],
  baseline: Record<string, number> | null,
): AccountChanges | null {
  if (!baseline) return null;
  return Object.fromEntries(
    accounts.map(({ id, type, totalValueInBaseCurrency }) => {
      const delta = new Decimal(totalValueInBaseCurrency)
        .minus(baseline[id] ?? 0)
        .toDecimalPlaces(2)
        .toNumber();
      return [id, type === "LIABILITY" && delta !== 0 ? -delta : delta];
    }),
  );
}
