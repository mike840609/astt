import {
  formatHoldingAmountInput,
  parseAmountInput,
  parseQuickAddUnitPrice,
} from "@/lib/amount-input";

interface EditableTransaction {
  type: string;
  quantity: number;
  unitPrice?: number | null;
  note?: string | null;
  createdAt: string;
  occurrenceDate?: string | null;
  isCash?: boolean;
}

interface TransactionEditForm {
  type: string;
  /** Masked with thousands separators, at the 8 decimals the column stores. */
  quantity: string;
  /** Buys and sells only: the same mask; blank when none was recorded. */
  unitPrice: string;
  note: string;
  /** Holdings only: local date and time for a datetime-local input, without seconds. */
  date: string;
  /** Cash only: the day it happened (YYYY-MM-DD); blank for the day it was entered. */
  occurredOn: string;
}

/** Only a buy or a sell has a unit price. */
export const hasUnitPrice = (tx: { type: string; isCash?: boolean }) =>
  !tx.isCash && (tx.type === "BUY" || tx.type === "SELL");

/**
 * What the edit form starts from. With `hideAmounts` (privacy mode) the amounts
 * start empty instead of showing what is stored.
 */
export function transactionEditForm(
  tx: EditableTransaction,
  { hideAmounts = false }: { hideAmounts?: boolean } = {},
): TransactionEditForm {
  // An occurrence is a calendar day, not an instant to shift across zones.
  const date = new Date(
    !tx.isCash && tx.occurrenceDate ? `${tx.occurrenceDate.slice(0, 10)}T00:00` : tx.createdAt,
  );
  const localTime = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  return {
    type: tx.type,
    quantity: hideAmounts ? "" : formatHoldingAmountInput(tx.quantity),
    unitPrice: hideAmounts || tx.unitPrice == null ? "" : formatHoldingAmountInput(tx.unitPrice),
    note: tx.note ?? "",
    date: localTime,
    // The stored day is UTC midnight, so slice it; otherwise the local entry day.
    occurredOn: tx.isCash ? (tx.occurrenceDate?.slice(0, 10) ?? localTime.slice(0, 10)) : "",
  };
}

/**
 * The fields to save: only those that differ from what the form started with.
 * Sending an untouched field is not harmless: the form shows a rounded amount and
 * a time without seconds, so saving a note used to change both, and the balance
 * with them.
 * With `hideAmounts` an amount that is still empty is kept, not cleared.
 */
export function transactionEditPatch(
  tx: EditableTransaction,
  form: TransactionEditForm,
  { hideAmounts = false }: { hideAmounts?: boolean } = {},
) {
  const initial = transactionEditForm(tx);
  let quantity = parseAmountInput(form.quantity) || 0;
  if (hideAmounts && form.quantity === "") {
    // A hidden adjustment that becomes another type loses its minus, as it does in
    // the visible form.
    quantity = form.type === "EDIT" ? tx.quantity : Math.abs(tx.quantity);
  }
  const unitPrice = parseQuickAddUnitPrice(form.unitPrice).value ?? null;
  return {
    ...(form.type !== initial.type && { type: form.type }),
    ...(quantity !== parseAmountInput(formatHoldingAmountInput(tx.quantity)) && { quantity }),
    ...(hasUnitPrice({ ...tx, type: form.type }) &&
      !(hideAmounts && form.unitPrice === "") &&
      unitPrice !== (tx.unitPrice ?? null) && { unitPrice }),
    ...(form.note !== initial.note && { note: form.note }),
    // The date of a generated holding row belongs to its rule. Cash rows have
    // `occurredOn`: when they were entered is when the balance moved.
    ...(form.date !== initial.date &&
      !tx.isCash &&
      !tx.occurrenceDate && { createdAt: new Date(form.date).toISOString() }),
    ...(form.occurredOn !== initial.occurredOn && { occurrenceDate: form.occurredOn || null }),
  };
}
