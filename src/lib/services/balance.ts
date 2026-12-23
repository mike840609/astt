import type { CashTransactionType, TransactionType } from "@/generated/prisma/client";
import { Decimal } from "@/generated/prisma/internal/prismaNamespace";
import { resolveRate } from "@/lib/services/exchange-rate-service";

type CashTxInput = { type: CashTransactionType; amount: number };
type HoldingTxInput = { type: TransactionType; quantity: number };

export function getCashTransactionAmountError(tx: CashTxInput): string | null {
  if (tx.type === "DEPOSIT" || tx.type === "WITHDRAWAL") {
    return tx.amount > 0 ? null : "Amount must be positive";
  }
  return tx.amount !== 0 ? null : "Adjustment amount cannot be zero";
}

/**
 * Calculates the net change to an account's cash balance for a cash transaction
 * create, edit, or delete operation.
 *
 * Pass `null` for `oldTx` on create, `null` for `newTx` on delete, and both
 * for an edit (PATCH). The result should be applied as `cashBalance += delta`.
 */
export function calculateBalanceDelta(
  oldTx: CashTxInput | null,
  newTx: CashTxInput | null,
): number {
  const toSign = (tx: CashTxInput): number => {
    if (tx.type === "DEPOSIT") return tx.amount;
    if (tx.type === "WITHDRAWAL") return -tx.amount;
    return tx.amount; // EDIT: amount is the explicit balance adjustment
  };
  return (newTx ? toSign(newTx) : 0) - (oldTx ? toSign(oldTx) : 0);
}

/**
 * Snap a float money delta to the DB's Decimal(18, 8) scale before handing it
 * to Prisma — float subtraction noise must never reach the column. Same
 * invariant as applyHoldingQuantityDelta in the transactions route.
 */
export function toDbMoneyDelta(delta: number): Decimal {
  return new Decimal(delta.toFixed(8));
}

export function getHoldingTransactionQuantityError(tx: HoldingTxInput): string | null {
  if (tx.type === "BUY" || tx.type === "SELL") {
    return tx.quantity > 0 ? null : "Quantity must be positive";
  }
  return tx.quantity !== 0 ? null : "Adjustment quantity cannot be zero";
}

function getHoldingQuantityEffect(tx: HoldingTxInput): number {
  if (tx.type === "BUY") return Math.abs(tx.quantity);
  if (tx.type === "SELL") return -Math.abs(tx.quantity);
  return tx.quantity; // EDIT: quantity is the explicit adjustment delta
}

export function normalizeHoldingTransactionQuantity(tx: HoldingTxInput): number {
  return tx.type === "EDIT" ? tx.quantity : Math.abs(tx.quantity);
}

export function calculateHoldingQuantityDelta(
  oldTx: HoldingTxInput | null,
  newTx: HoldingTxInput | null,
): number {
  return (
    (newTx ? getHoldingQuantityEffect(newTx) : 0) - (oldTx ? getHoldingQuantityEffect(oldTx) : 0)
  );
}

/**
 * What a purchase costs or a sale brings in, in the account's currency at the
 * column's 8 decimals. Null when the exchange rate is unknown: callers must then
 * write nothing instead of guessing an amount of real money.
 */
export function tradeCashAmount(
  trade: {
    quantity: Decimal | number;
    unitPrice: number;
    /** Shares per unit: 100 for an option contract. */
    multiplier?: number | null;
    currency: string;
  },
  accountCurrency: string,
  rates: Map<string, number>,
): Decimal | null {
  const rate = resolveRate(rates, trade.currency, accountCurrency);
  if (rate === undefined) return null;
  const amount = new Decimal(trade.quantity)
    .times(trade.unitPrice)
    .times(trade.multiplier ?? 1)
    .times(rate);
  return new Decimal(amount.toFixed(8));
}

/**
 * A quantity edit the user marked as a stock split: `cashDebit` 0 on an EDIT row
 * says the change is explained and no cash moved.
 */
export function isSplitTransaction(tx: {
  type: TransactionType;
  cashDebit?: Decimal | null;
}): boolean {
  return tx.type === "EDIT" && tx.cashDebit != null && tx.cashDebit.isZero();
}
