/** One purchase or sale as entered in a form. */
export interface TradeInput {
  /** NaN while the field is empty or invalid. */
  quantity: number;
  unitPrice: number;
  /** Shares per unit: 100 for an option contract. */
  multiplier?: number;
  currency: string;
}

type TradeCash =
  | { amount: number; problem?: undefined }
  | { amount: null; problem: "incomplete" | "noRate" };

/**
 * Preview of the cash a trade moves, in the account's currency. The server
 * computes the stored amount again (tradeCashAmount in services/balance.ts); like
 * there, an unknown exchange rate is a problem to report, never a rate of 1.
 */
export function previewTradeCash(
  { quantity, unitPrice, multiplier = 1, currency }: TradeInput,
  accountCurrency: string,
  rates: Record<string, number>,
): TradeCash {
  const rate = currency === accountCurrency ? 1 : rates[`${currency}_${accountCurrency}`];
  if (rate === undefined) return { amount: null, problem: "noRate" };
  if (!(quantity > 0) || !(unitPrice > 0)) return { amount: null, problem: "incomplete" };
  return { amount: Number((quantity * unitPrice * multiplier * rate).toFixed(8)) };
}
