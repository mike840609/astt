"use client";
import { useQuickAction } from "./use-quick-action";

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SignToggle } from "@/components/ui/sign-toggle";
import { formatCurrency } from "@/lib/currencies";
import { maskAmountInput, parseAmountInput, formatAmountInput } from "@/lib/amount-input";
import { getPrivacyModeSnapshot, usePrivacyMode } from "@/components/layout/privacy-mode-context";

// The scale balances are stored with. Showing fewer would save a rounded balance.
const BALANCE_FRACTION_DIGITS = 8;

/** Today as a local-timezone YYYY-MM-DD string (for the occurrence-date input). */
function localToday(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

interface InlineBalanceEditorProps {
  currentBalance: number;
  currency: string;
  notePlaceholder?: string;
  onSave: (newBalance: number, note?: string, occurrenceDate?: string) => Promise<void>;
  mode?: "hero" | "inline";
  inlineLabel?: string;
  /** Also open on the "n" key, where editing the balance is the page's main action. */
  opensOnNewItem?: boolean;
  /** Assets can be overdrawn; a debt is entered as a positive amount. */
  allowNegative?: boolean;
}

export function InlineBalanceEditor({
  currentBalance,
  currency,
  notePlaceholder,
  onSave,
  mode = "hero",
  inlineLabel,
  opensOnNewItem = false,
  allowNegative = false,
}: InlineBalanceEditorProps) {
  const t = useTranslations();
  const errorId = useId();
  const [editing, setEditing] = useState(false);
  const [balance, setBalance] = useState("");
  // An amount nobody typed must never be saved: it can be older than the balance
  // by the time Save is pressed (a refresh, or a recurring rule that posted).
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  // Calendar day the cash flow happened (#500) — defaults to today each time
  // the editor opens; the logged EDIT transaction is stamped with it.
  const [occurredOn, setOccurredOn] = useState(localToday);
  const [saving, setSaving] = useState(false);
  const { privacyMode } = usePrivacyMode();
  const inputRef = useRef<HTMLInputElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  // Typing replaces the old balance; closing goes back to where editing started.
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      editButtonRef.current?.focus();
    }
  }, [editing]);

  function open() {
    // Hidden values stay hidden: with privacy mode on the field starts empty. Read
    // the preference itself: a quick action opens the editor during hydration, when
    // `privacyMode` still has its masked start value.
    setBalance(
      getPrivacyModeSnapshot() ? "" : formatAmountInput(currentBalance, BALANCE_FRACTION_DIGITS),
    );
    setTouched(false);
    setError("");
    setNote("");
    setOccurredOn(localToday());
    setEditing(true);
  }

  function close() {
    restoreFocus.current = true;
    setEditing(false);
  }

  useQuickAction("balance", open);
  const openFromKeyboard = useEffectEvent(() => {
    // Opening again would discard what is being entered.
    if (!editing) open();
  });
  useEffect(() => {
    if (!opensOnNewItem) return;
    const handler = () => openFromKeyboard();
    window.addEventListener("new-item", handler);
    return () => window.removeEventListener("new-item", handler);
  }, [opensOnNewItem]);

  // Hiding values while the editor is open must hide the balance in it as well.
  const [wasPrivate, setWasPrivate] = useState(privacyMode);
  if (wasPrivate !== privacyMode) {
    setWasPrivate(privacyMode);
    if (privacyMode) setEditing(false);
  }

  function updateBalance(next: string) {
    setError("");
    setTouched(true);
    setBalance(next);
  }

  function handleBalanceChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = maskAmountInput(e.target.value, { allowNegative });
    if (next !== null) updateBalance(next);
  }

  function handleBalanceBlur() {
    if (!touched || !balance) return;
    const parsed = parseAmountInput(balance);
    if (isNaN(parsed)) {
      setError(t("accountDetail.invalidAmount"));
      return;
    }
    setBalance(formatAmountInput(parsed, BALANCE_FRACTION_DIGITS));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const noAmount = !touched || balance === "";
    const parsed = parseAmountInput(balance);
    // The note and date belong to a balance change; without one nothing stores them.
    if ((note.trim() || occurredOn !== localToday()) && (noAmount || parsed === currentBalance)) {
      setError(t("accountDetail.noteNeedsBalance"));
      inputRef.current?.focus();
      return;
    }
    if (noAmount) {
      close();
      return;
    }

    if (isNaN(parsed)) {
      setError(t("accountDetail.invalidAmount"));
      inputRef.current?.focus();
      return;
    }

    // Also when it equals the balance on the page, which can be out of date. The
    // server ignores an amount that changes nothing.
    setSaving(true);
    try {
      await onSave(parsed, note || undefined, occurredOn || undefined);
      close();
    } catch {
      // onSave surfaces its own error toast; keep the editor open with the entered value.
    } finally {
      setSaving(false);
    }
  }

  // Enter submits the form natively, which browsers already hold back while an
  // IME is composing. Escape has no such default, so check for it here (229 is
  // Safari, which ends the composition before the key event).
  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Escape" || saving) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    close();
  }

  if (editing) {
    return (
      <form
        noValidate
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
        className="flex flex-col gap-2 mt-1 max-w-xs"
      >
        <div className="flex gap-2">
          <Input
            ref={inputRef}
            type="text"
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            aria-label={t("accountDetail.newBalance")}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            placeholder={t("accountDetail.enterBalance")}
            value={balance}
            // Refuse a stray key before it replaces the selected balance.
            onBeforeInput={(e) => {
              if (maskAmountInput(e.data ?? "", { allowNegative }) === null) e.preventDefault();
            }}
            onChange={handleBalanceChange}
            onBlur={handleBalanceBlur}
            className="h-11 md:h-8 flex-1 min-w-[160px]"
          />
          {allowNegative && (
            <SignToggle value={balance} onChange={updateBalance} inputRef={inputRef} />
          )}
        </div>
        {error && (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <Input
          type="date"
          aria-label={t("accountDetail.labelOccurredOn")}
          value={occurredOn}
          onChange={(e) => setOccurredOn(e.target.value)}
          min="1970-01-01"
          max={new Date().toLocaleDateString("sv")}
          className="h-11 md:h-8 text-sm"
        />
        <Input
          placeholder={notePlaceholder ?? t("accountDetail.notePlaceholderSalary")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="h-11 md:h-8 text-sm"
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm" mobileTouch className="flex-1" disabled={saving}>
            {saving ? t("common.saving") : t("common.save")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            mobileTouch
            className="flex-1"
            onClick={close}
          >
            {t("common.cancel")}
          </Button>
        </div>
      </form>
    );
  }

  const displayValue = privacyMode ? "***" : formatCurrency(currentBalance, currency);
  const editLabel = t("common.edit");

  if (mode === "inline") {
    return (
      <button
        type="button"
        ref={editButtonRef}
        onClick={open}
        aria-label={`${inlineLabel ?? ""} ${displayValue}. ${editLabel}`.trim()}
        className="group inline-flex items-center gap-1.5 pointer-coarse:min-h-11 rounded-md px-1 -mx-1 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none transition-colors"
      >
        {inlineLabel && <span className="text-muted-foreground">{inlineLabel}</span>}
        <span aria-live="polite" className="tabular-nums font-medium text-foreground">
          {displayValue}
        </span>
        <Pencil
          aria-hidden
          className="h-3 w-3 text-muted-foreground/60 group-hover:text-foreground transition-colors"
        />
      </button>
    );
  }

  return (
    <button
      type="button"
      ref={editButtonRef}
      onClick={open}
      aria-label={`${inlineLabel ?? ""} ${displayValue}. ${editLabel}`.trim()}
      className="group inline-flex items-center gap-2 pointer-coarse:min-h-11 rounded-md px-1 -mx-1 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none transition-colors text-left"
    >
      <span
        aria-live="polite"
        className="text-4xl font-bold tracking-tight tabular-nums text-foreground"
      >
        {displayValue}
      </span>
      <Pencil
        aria-hidden
        className="h-4 w-4 text-muted-foreground/60 group-hover:text-foreground transition-colors shrink-0"
      />
    </button>
  );
}
