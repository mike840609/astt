import { describe, expect, it } from "vitest";
import { transactionEditForm, transactionEditPatch } from "@/lib/transaction-edit";

const buy = {
  type: "BUY",
  quantity: 0.12345678,
  note: null,
  createdAt: "2026-03-04T05:06:07.890Z",
  occurrenceDate: null,
};
const deposit = { ...buy, type: "DEPOSIT", quantity: 1234.5678, isCash: true };

describe("editing a transaction", () => {
  it.each([buy, deposit])("shows all 8 decimals of a stored amount", (tx) => {
    const quantity = transactionEditForm({ ...tx, quantity: 1234.12345678 }).quantity;
    expect(quantity).toBe("1,234.12345678");
  });

  it.each([buy, deposit, { ...deposit, occurrenceDate: "2026-03-01T00:00:00.000Z" }])(
    "sends nothing when nothing was changed",
    (tx) => {
      const form = transactionEditForm(tx);
      expect(transactionEditPatch(tx, form)).toEqual({});
      expect(
        transactionEditPatch(tx, { ...form, quantity: form.quantity.replace(",", "") }),
      ).toEqual({});
    },
  );

  it("sends only the note when only the note was changed", () => {
    for (const tx of [buy, deposit]) {
      const form = { ...transactionEditForm(tx), note: "fixed" };
      expect(transactionEditPatch(tx, form)).toEqual({ note: "fixed" });
    }
  });

  it("sends each field that was changed", () => {
    const form = transactionEditForm(buy);
    expect(transactionEditPatch(buy, { ...form, quantity: "0.12345679" })).toEqual({
      quantity: 0.12345679,
    });
    expect(transactionEditPatch(buy, { ...form, type: "SELL" })).toEqual({ type: "SELL" });
    expect(transactionEditPatch(buy, { ...form, date: "2026-03-05T10:00" })).toEqual({
      createdAt: new Date("2026-03-05T10:00").toISOString(),
    });
    expect(transactionEditPatch({ ...buy, note: "x" }, { ...form, note: "" })).toEqual({
      note: "",
    });
  });

  it("changes and clears the day a cash transaction happened", () => {
    const tx = { ...deposit, occurrenceDate: "2026-03-01T00:00:00.000Z" };
    const form = transactionEditForm(tx);
    expect(form.occurredOn).toBe("2026-03-01");
    expect(transactionEditPatch(tx, { ...form, occurredOn: "2026-03-02" })).toEqual({
      occurrenceDate: "2026-03-02",
    });
    expect(transactionEditPatch(tx, { ...form, occurredOn: "" })).toEqual({ occurrenceDate: null });
  });

  it("never moves the instant a cash transaction was entered", () => {
    const form = transactionEditForm(deposit);
    expect(transactionEditPatch(deposit, { ...form, date: "2026-03-05T10:00" })).toEqual({});
  });

  it("never moves the date of a recurring purchase, which its rule owns", () => {
    const tx = { ...buy, occurrenceDate: "2026-03-01T00:00:00.000Z" };
    const form = transactionEditForm(tx);
    expect(form.date).toBe("2026-03-01T00:00");
    expect(transactionEditPatch(tx, { ...form, date: "2026-03-05T10:00" })).toEqual({});
  });
});
