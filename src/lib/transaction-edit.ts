import { formatHoldingAmountInput, parseAmountInput } from "@/lib/amount-input";

interface EditableTransaction {
  type: string;
  quantity: number;
  note?: string | null;
  createdAt: string;
  occurrenceDate?: string | null;
  isCash?: boolean;
}

interface TransactionEditForm {
  type: string;
  /** Masked with thousands separators, at the 8 decimals the column stores. */
  quantity: string;
  note: string;
  /** Holdings only: local date and time for a datetime-local input, without seconds. */
  date: string;
  /** Cash only: the day it happened (YYYY-MM-DD); blank for the day it was entered. */
  occurredOn: string;
}

/** What the edit form starts from. */
export function transactionEditForm(tx: EditableTransaction): TransactionEditForm {
  // An occurrence is a calendar day, not an instant to shift across zones.
  const date = new Date(
    !tx.isCash && tx.occurrenceDate ? `${tx.occurrenceDate.slice(0, 10)}T00:00` : tx.createdAt,
  );
  const localTime = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  return {
    type: tx.type,
    quantity: formatHoldingAmountInput(tx.quantity),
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
 */
export function transactionEditPatch(tx: EditableTransaction, form: TransactionEditForm) {
  const initial = transactionEditForm(tx);
  const quantity = parseAmountInput(form.quantity) || 0;
  return {
    ...(form.type !== initial.type && { type: form.type }),
    ...(quantity !== parseAmountInput(initial.quantity) && { quantity }),
    ...(form.note !== initial.note && { note: form.note }),
    // The date of a generated holding row belongs to its rule. Cash rows have
    // `occurredOn`: when they were entered is when the balance moved.
    ...(form.date !== initial.date &&
      !tx.isCash &&
      !tx.occurrenceDate && { createdAt: new Date(form.date).toISOString() }),
    ...(form.occurredOn !== initial.occurredOn && { occurrenceDate: form.occurredOn || null }),
  };
}
