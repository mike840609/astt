"use client";
import { getPrivacyModeSnapshot, usePrivacyMode } from "@/components/layout/privacy-mode-context";

import { useRef, useState, useEffect, useCallback, startTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatPrice, formatQuantity } from "@/lib/currencies";
import {
  maskAmountInput,
  parseAmountInput,
  formatAmountInput,
  formatHoldingAmountInput,
  parseQuickAddUnitPrice,
} from "@/lib/amount-input";
import type { SerializedTransaction } from "@/lib/types";
import {
  compareTransactionsDesc,
  formatTransactionDateKey,
  isBackdated,
} from "@/lib/transaction-dates";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SwipeableRow } from "@/components/ui/swipeable-row";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { useCommandTarget } from "@/hooks/use-command-target";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SignToggle } from "@/components/ui/sign-toggle";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { assertOk, errorText } from "@/lib/api-error";
import { commitPendingDeletes, showUndoDeleteToast } from "@/lib/undo-delete";

const TYPE_VARIANTS: Record<string, "default" | "secondary" | "destructive"> = {
  BUY: "default",
  SELL: "destructive",
  DEPOSIT: "default",
  WITHDRAWAL: "destructive",
  EDIT: "secondary",
};

function getDisplayQuantity(tx: SerializedTransaction, isCash: boolean): number {
  const txType = tx.type as string;
  if (isCash) {
    if (txType === "DEPOSIT") return Math.abs(tx.quantity);
    if (txType === "WITHDRAWAL") return -Math.abs(tx.quantity);
    return tx.quantity;
  }
  if (txType === "BUY") return Math.abs(tx.quantity);
  if (txType === "SELL") return -Math.abs(tx.quantity);
  return tx.quantity;
}

interface TxRowProps {
  tx: SerializedTransaction;
  typeLabel: string;
  typeVariant: "default" | "secondary" | "destructive";
  symbol: string | null;
  qty: string;
  time: string;
  /** Date and time for the actions label, so same-time rows on different days differ. */
  when: string;
  onEdit: () => void;
  onDelete: () => void;
  tCommon: ReturnType<typeof useTranslations>;
}

function SwipeableTxRow({
  tx,
  typeLabel,
  typeVariant,
  symbol,
  qty,
  time,
  when,
  onEdit,
  onDelete,
  tCommon,
}: TxRowProps) {
  const { privacyMode } = usePrivacyMode();
  return (
    <SwipeableRow
      actions={[
        {
          label: tCommon("edit"),
          icon: Pencil,
          color: "bg-blue-500",
          onClick: onEdit,
        },
        {
          label: tCommon("delete"),
          icon: Trash2,
          color: "bg-destructive",
          onClick: onDelete,
        },
      ]}
      onFullSwipe={onDelete}
      className="flex items-center gap-3 px-4 py-3.5 bg-card hover:bg-muted/40 active:bg-muted/60 transition-colors relative z-10"
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          {symbol && <span className="font-mono font-semibold text-sm">{symbol}</span>}
          <Badge variant={typeVariant} className="text-[10px] px-1.5 py-0 h-4 rounded-sm">
            {typeLabel}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground mt-0.5">
          {[time, privacyMode ? null : tx.note].filter(Boolean).join(" · ")}
        </p>
      </div>
      <div className="text-right shrink-0">
        <p className="text-sm font-medium tabular-nums">{privacyMode ? "***" : qty}</p>
        {!privacyMode && tx.unitPrice != null && (
          <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
            @ {formatPrice(tx.unitPrice, tx.holding?.currency ?? "USD")}
          </p>
        )}
      </div>
      {/* Keyboard / screen-reader path — swipe is the primary touch affordance */}
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={tCommon("transactionActionsFor", {
            name: symbol ?? tCommon("cash"),
            type: typeLabel,
            time: when,
          })}
          className="inline-flex items-center justify-center rounded-md h-9 w-9 sm:h-7 sm:w-7 pointer-coarse:-mr-1.5 pointer-coarse:h-11 pointer-coarse:w-11 text-muted-foreground hover:bg-accent hover:text-accent-foreground shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onEdit}>
            <Pencil className="mr-2 h-4 w-4" />
            {tCommon("edit")}
          </DropdownMenuItem>
          <DropdownMenuItem className="text-destructive" onClick={onDelete}>
            <Trash2 className="mr-2 h-4 w-4" />
            {tCommon("delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SwipeableRow>
  );
}

export function TransactionHistory({
  accountId,
  isBank: _isBank,
  accountType = "ASSET",
  refreshTrigger,
}: {
  accountId: string;
  isBank?: boolean;
  accountType?: "ASSET" | "LIABILITY";
  refreshTrigger?: number;
}) {
  const router = useRouter();
  useCommandTarget("transactions");
  const t = useTranslations("transactionHistory");
  const tCommon = useTranslations("common");
  const isMobile = useIsMobile();

  // For a liability the balance is debt owed, so a cash DEPOSIT reads as a
  // "charge/borrow" and a WITHDRAWAL as a "payment" — labels only (same enum).
  const isLiability = accountType === "LIABILITY";
  const cashTypeKey = (txType: string, isCash: boolean): Parameters<typeof t>[0] => {
    if (isCash && isLiability && (txType === "DEPOSIT" || txType === "WITHDRAWAL")) {
      return (
        txType === "DEPOSIT" ? "typeDepositLiability" : "typeWithdrawalLiability"
      ) as Parameters<typeof t>[0];
    }
    return `type${txType.charAt(0) + txType.slice(1).toLowerCase()}` as Parameters<typeof t>[0];
  };
  // On a liability the "good" direction is reducing debt, so flip the badge:
  // a charge (DEPOSIT, debt up) is destructive and a payment (WITHDRAWAL, debt
  // down) is neutral — the inverse of the asset mapping. (Amount text is
  // uncolored; only the badge signals direction.)
  const cashTypeVariant = (
    txType: string,
    isCash: boolean,
  ): "default" | "secondary" | "destructive" => {
    if (isCash && isLiability && (txType === "DEPOSIT" || txType === "WITHDRAWAL")) {
      return txType === "DEPOSIT" ? "destructive" : "default";
    }
    return TYPE_VARIANTS[txType] ?? "secondary";
  };

  // Dialog state
  const [editingTx, setEditingTx] = useState<SerializedTransaction | null>(null);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Set<string>>(new Set());

  // Form state
  const [editType, setEditType] = useState("BUY");
  const [editQuantity, setEditQuantity] = useState("");
  const quantityRef = useRef<HTMLInputElement>(null);
  const [editUnitPrice, setEditUnitPrice] = useState("");
  const [unitPriceError, setUnitPriceError] = useState("");
  // Opened in privacy mode: the amounts start empty, and an empty one is kept.
  const [amountsHidden, setAmountsHidden] = useState(false);
  const [editNote, setEditNote] = useState("");
  const [editDate, setEditDate] = useState("");
  // Cash only: the calendar day the cash flow happened (YYYY-MM-DD). Cleared
  // by the user ⇒ null on save ⇒ display/analysis fall back to createdAt.
  const [editOccurredOn, setEditOccurredOn] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  function handleEditQuantityChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = maskAmountInput(e.target.value, { allowNegative: editType === "EDIT" });
    if (next !== null) setEditQuantity(next);
  }

  // Only an adjustment has a sign; the other types say the direction themselves.
  function handleEditTypeChange(type: string) {
    setEditType(type);
    if (type !== "EDIT") setEditQuantity((prev) => prev.replace(/^-/, ""));
  }

  function handleEditQuantityBlur() {
    const val = editQuantity.replace(/,/g, "");
    if (!val) return;
    const parsed = parseAmountInput(val);
    if (isNaN(parsed)) return;
    setEditQuantity(formatAmountInput(parsed, 6));
  }

  const pricedEdit =
    Boolean(editingTx) &&
    !(editingTx as SerializedTransaction & { isCash?: boolean }).isCash &&
    (editType === "BUY" || editType === "SELL");
  const keepsQuantity = amountsHidden && editQuantity === "";
  const keepsUnitPrice = amountsHidden && editUnitPrice === "";
  const parsedUnitPrice = parseQuickAddUnitPrice(editUnitPrice);
  const nextUnitPrice = parsedUnitPrice.value ?? null;
  const unitPriceChanged =
    pricedEdit && !keepsUnitPrice && nextUnitPrice !== (editingTx?.unitPrice ?? null);
  const losesUnitPrice =
    Boolean(editingTx) &&
    !(editingTx as SerializedTransaction & { isCash?: boolean }).isCash &&
    editType === "EDIT" &&
    editingTx!.type !== "EDIT" &&
    (editingTx!.unitPrice != null || editUnitPrice !== "");
  // Mirrors the server: filling in a price that was missing moves no cash.
  const cashWillChange =
    Boolean(editingTx?.movesCash) &&
    ((!keepsQuantity &&
      Math.abs(parseAmountInput(editQuantity)) !== Math.abs(editingTx!.quantity)) ||
      (unitPriceChanged && editingTx!.unitPrice != null && nextUnitPrice != null));

  const [transactions, setTransactions] = useState<SerializedTransaction[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingInitialData, setIsLoadingInitialData] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  // A failed page load must not look like "No transactions yet".
  const [loadError, setLoadError] = useState(false);

  const loadMore = useCallback(
    async (cursor?: string) => {
      const isInitial = cursor === undefined;
      if (isInitial) setIsLoadingInitialData(true);
      else setIsLoadingMore(true);
      try {
        const url = cursor
          ? `/api/accounts/${accountId}/transactions?cursor=${cursor}&limit=20`
          : `/api/accounts/${accountId}/transactions?limit=20`;
        // 401/404/5xx carry no `data`; a network error or bad body throws. Either
        // way show an error with Retry (catch below), never an empty list that reads
        // as "no transactions".
        const res = await fetch(url);
        if (!res.ok) throw new Error(`transactions ${res.status}`);
        setLoadError(false);
        const json = (await res.json()) as {
          data: {
            transactions: (SerializedTransaction & { quantity: string | number })[];
            nextCursor?: string;
            hasMore: boolean;
          };
        };
        const page = json.data;
        const normalized = page.transactions.map((t) => ({
          ...t,
          quantity: Number(t.quantity),
          unitPrice: t.unitPrice == null ? null : Number(t.unitPrice),
        })) as SerializedTransaction[];
        if (isInitial) {
          setTransactions(normalized);
        } else {
          setTransactions((prev) => [...prev, ...normalized]);
        }
        setNextCursor(page.nextCursor ?? null);
        setHasMore(page.hasMore);
      } catch {
        setLoadError(true);
      } finally {
        if (isInitial) setIsLoadingInitialData(false);
        else setIsLoadingMore(false);
      }
    },
    [accountId],
  );

  // Initial load
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadMore();
  }, [loadMore]);

  // Re-load from start when refreshTrigger changes (after mutations)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (refreshTrigger) void loadMore();
  }, [refreshTrigger, loadMore]);

  // Hiding values while the form is open must hide the amounts in it as well.
  const { privacyMode } = usePrivacyMode();
  const [wasPrivate, setWasPrivate] = useState(privacyMode);
  if (wasPrivate !== privacyMode) {
    setWasPrivate(privacyMode);
    if (privacyMode) setEditingTx(null);
  }

  const handleEditClick = (t: SerializedTransaction) => {
    setEditingTx(t);
    setEditType(t.type);
    const hidden = getPrivacyModeSnapshot();
    setAmountsHidden(hidden);
    setEditQuantity(hidden ? "" : formatAmountInput(t.quantity, 6));
    setEditUnitPrice(hidden || t.unitPrice == null ? "" : formatHoldingAmountInput(t.unitPrice));
    setUnitPriceError("");
    setEditNote(t.note || "");

    // Format date for datetime-local input
    const isCash = Boolean((t as SerializedTransaction & { isCash?: boolean }).isCash);
    // An occurrence is a calendar day, not an instant to shift across zones.
    const date = new Date(
      !isCash && t.occurrenceDate ? `${t.occurrenceDate.slice(0, 10)}T00:00` : t.createdAt,
    );
    // Convert to local datetime string format YYYY-MM-DDThh:mm
    const tzOffset = date.getTimezoneOffset() * 60000;
    const localISOTime = new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
    setEditDate(localISOTime);

    // Cash only: prefill with the stored occurrence day (already UTC
    // midnight, so slice the ISO string directly) or the local entry day.
    setEditOccurredOn(isCash ? (t.occurrenceDate?.slice(0, 10) ?? localISOTime.slice(0, 10)) : "");
  };

  const handleEditSave = async () => {
    if (!editingTx) return;
    const editingIsCash = Boolean(
      (editingTx as SerializedTransaction & { isCash?: boolean }).isCash,
    );
    if (!keepsQuantity && !Number.isFinite(parseAmountInput(editQuantity))) {
      toast.error(t("quantityInvalid"));
      quantityRef.current?.focus();
      return;
    }
    if (pricedEdit) {
      const clearsPrice = !keepsUnitPrice && editingTx.unitPrice != null && !parsedUnitPrice.value;
      const problem = parsedUnitPrice.error
        ? t("unitPriceInvalid")
        : clearsPrice && editingTx.movesCash
          ? t("unitPriceRequired")
          : "";
      setUnitPriceError(problem);
      if (problem) {
        document.getElementById("unitPrice")?.focus();
        return;
      }
    }
    let quantity: number | undefined = Number(editQuantity.replace(/,/g, ""));
    if (keepsQuantity) {
      // A new type still needs the amount: only an adjustment has a sign.
      const kept = editType === "EDIT" ? editingTx.quantity : Math.abs(editingTx.quantity);
      quantity = editType === editingTx.type ? undefined : kept;
    }
    setIsSubmitting(true);
    try {
      await commitPendingDeletes(accountId);
      const res = await fetch(`/api/accounts/${accountId}/transactions/${editingTx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingTx.id,
          type: editType,
          quantity,
          ...(unitPriceChanged && { unitPrice: nextUnitPrice }),
          note: editNote,
          ...((editingIsCash || !editingTx.occurrenceDate) && {
            createdAt: new Date(editDate).toISOString(),
          }),
          ...(editingIsCash && { occurrenceDate: editOccurredOn || null }),
        }),
      });

      await assertOk(res, tCommon("sessionExpired"));

      toast.success(t("updateSuccess"));
      setEditingTx(null);
      void loadMore();
      startTransition(() => {
        router.refresh();
      }); // Refresh holdings on parent page
    } catch (error) {
      toast.error(errorText(error, t("updateFailed")));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteTx = (tx: SerializedTransaction) => {
    const isCash = (tx as SerializedTransaction & { isCash?: boolean }).isCash;
    const symbol = isCash ? null : (tx.holding?.symbol ?? null);
    const message = symbol ? t("deleteSuccessSymbol", { symbol }) : t("deleteSuccess");

    const restore = () =>
      setPendingDeleteIds((prev) => {
        const next = new Set(prev);
        next.delete(tx.id);
        return next;
      });
    setPendingDeleteIds((prev) => new Set(prev).add(tx.id));
    showUndoDeleteToast({
      message,
      undoLabel: tCommon("undo"),
      accountId,
      notSaved: tCommon("notSavedDeleteFailed"),
      onUndo: restore,
      onDeleted: () => {
        void loadMore();
        startTransition(() => {
          router.refresh();
        });
      },
      onCommit: async () => {
        try {
          const res = await fetch(`/api/accounts/${accountId}/transactions/${tx.id}`, {
            method: "DELETE",
            keepalive: true,
          });
          // 404: it is already gone, for example with its holding.
          if (res.status !== 404) await assertOk(res, tCommon("sessionExpired"));
          return true;
        } catch (error) {
          toast.error(errorText(error, t("deleteFailed")));
          restore();
          return false;
        }
      },
    });
  };

  // An open form stays: a pending delete that is carried out before the save reloads
  // the list, and the form must not vanish meanwhile.
  if (isLoadingInitialData && !editingTx) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-medium">{t("title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground text-center py-8">{t("loading")}</p>
        </CardContent>
      </Card>
    );
  }

  // Group by the effective date (occurrenceDate ?? createdAt) so a backdated
  // cash entry lands under the day it actually happened. The server pages by
  // createdAt, so re-sort the accumulated rows or a backdated entry would
  // split its date group.
  const dateGroups = [...transactions]
    .sort(compareTransactionsDesc)
    .reduce<{ dateKey: string; items: SerializedTransaction[] }[]>((acc, tx) => {
      const dateKey = formatTransactionDateKey(tx);
      const last = acc[acc.length - 1];
      if (last && last.dateKey === dateKey) {
        last.items.push(tx);
      } else {
        acc.push({ dateKey, items: [tx] });
      }
      return acc;
    }, []);

  const editFormBody = (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="type">{t("labelType")}</Label>
        <Select
          value={editType}
          // The server refuses another type for a row that moved cash.
          disabled={Boolean(editingTx?.movesCash)}
          onValueChange={(v) => v && handleEditTypeChange(v)}
        >
          <SelectTrigger
            id="type"
            aria-describedby={editingTx?.movesCash ? "type-locked" : undefined}
            className="w-full min-h-11 md:min-h-8"
          >
            <SelectValue>
              {(() => {
                const editIsCash = Boolean(
                  (editingTx as SerializedTransaction & { isCash?: boolean })?.isCash,
                );
                const k = cashTypeKey(editType, editIsCash);
                return editType && t.has(k) ? t(k) : t("labelType");
              })()}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(editingTx as SerializedTransaction & { isCash?: boolean })?.isCash ? (
              <>
                <SelectItem value="DEPOSIT">{t(cashTypeKey("DEPOSIT", true))}</SelectItem>
                <SelectItem value="WITHDRAWAL">{t(cashTypeKey("WITHDRAWAL", true))}</SelectItem>
                <SelectItem value="EDIT">{t("typeEdit")}</SelectItem>
              </>
            ) : (
              <>
                <SelectItem value="BUY">{t("typeBuy")}</SelectItem>
                <SelectItem value="SELL">{t("typeSell")}</SelectItem>
                <SelectItem value="EDIT">{t("typeEdit")}</SelectItem>
              </>
            )}
          </SelectContent>
        </Select>
        {editingTx?.movesCash && (
          <p id="type-locked" className="text-xs text-muted-foreground">
            {t("typeLocked")}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="quantity">{t("labelQuantity")}</Label>
        <div className="flex gap-2">
          <Input
            id="quantity"
            ref={quantityRef}
            type="text"
            inputMode="decimal"
            value={editQuantity}
            onChange={handleEditQuantityChange}
            onBlur={handleEditQuantityBlur}
            placeholder={amountsHidden ? t("amountHidden") : undefined}
            className="min-h-11 md:min-h-8"
          />
          {editType === "EDIT" && (
            <SignToggle value={editQuantity} onChange={setEditQuantity} inputRef={quantityRef} />
          )}
        </div>
      </div>
      {pricedEdit && (
        <div className="space-y-2">
          <Label htmlFor="unitPrice">{t("labelUnitPrice")}</Label>
          <div className="flex items-center gap-2">
            <Input
              id="unitPrice"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={editUnitPrice}
              onChange={(e) => {
                const next = maskAmountInput(e.target.value);
                if (next === null) return;
                setUnitPriceError("");
                setEditUnitPrice(next);
              }}
              onBlur={() => {
                const { value } = parseQuickAddUnitPrice(editUnitPrice);
                if (value) setEditUnitPrice(formatHoldingAmountInput(value));
              }}
              placeholder={amountsHidden ? t("amountHidden") : undefined}
              aria-invalid={unitPriceError ? true : undefined}
              aria-describedby={unitPriceError ? "unitPrice-error" : undefined}
              className="min-w-0 flex-1 min-h-11 md:min-h-8"
            />
            <span className="text-xs text-muted-foreground shrink-0">
              {editingTx?.holding?.currency}
            </span>
          </div>
          {unitPriceError && (
            <p id="unitPrice-error" role="alert" className="text-xs text-destructive">
              {unitPriceError}
            </p>
          )}
        </div>
      )}
      <p role="status" className="text-xs text-muted-foreground empty:my-0">
        {cashWillChange ? t("cashWillChange") : losesUnitPrice ? t("priceRemoved") : null}
      </p>
      <div className="space-y-2">
        <Label htmlFor="date">{t("labelDate")}</Label>
        <Input
          id="date"
          type="datetime-local"
          disabled={Boolean(
            editingTx?.occurrenceDate &&
            !(editingTx as SerializedTransaction & { isCash?: boolean }).isCash,
          )}
          value={editDate}
          onChange={(e) => setEditDate(e.target.value)}
          className="min-h-11 md:min-h-8"
        />
      </div>
      {Boolean((editingTx as SerializedTransaction & { isCash?: boolean })?.isCash) && (
        <div className="space-y-2">
          <Label htmlFor="occurredOn">{t("labelOccurredOn")}</Label>
          <Input
            id="occurredOn"
            type="date"
            value={editOccurredOn}
            onChange={(e) => setEditOccurredOn(e.target.value)}
            min="1970-01-01"
            max={new Date().toLocaleDateString("sv")}
            className="min-h-11 md:min-h-8"
          />
          {isBackdated(editOccurredOn) && (
            <p className="text-xs text-muted-foreground">{t("backdateNote")}</p>
          )}
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="note">{t("labelNote")}</Label>
        <Input
          id="note"
          maxLength={500}
          value={editNote}
          onChange={(e) => setEditNote(e.target.value)}
          className="min-h-11 md:min-h-8"
        />
      </div>
      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
        <Button
          variant="outline"
          className="min-h-11 md:min-h-8"
          onClick={() => setEditingTx(null)}
        >
          {tCommon("cancel")}
        </Button>
        <Button className="min-h-11 md:min-h-8" onClick={handleEditSave} disabled={isSubmitting}>
          {isSubmitting ? tCommon("saving") : tCommon("save")}
        </Button>
      </div>
    </div>
  );

  const mobileEditForm = (
    <Drawer open={!!editingTx} onOpenChange={(open) => !open && setEditingTx(null)}>
      <DrawerContent showCloseButton={false}>
        <DrawerHeader>
          <DrawerTitle>{t("editTitle")}</DrawerTitle>
        </DrawerHeader>
        <div className="px-4 pb-4">{editFormBody}</div>
      </DrawerContent>
    </Drawer>
  );

  const desktopEditForm = (
    <Dialog open={!!editingTx} onOpenChange={(open) => !open && setEditingTx(null)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("editTitle")}</DialogTitle>
        </DialogHeader>
        {editFormBody}
      </DialogContent>
    </Dialog>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle id={"transactions-" + accountId} tabIndex={-1} className="text-base font-medium">
          {t("title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadError && transactions.length === 0 ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
            <p className="text-muted-foreground">{t("loadFailed")}</p>
            <Button variant="secondary" onClick={() => void loadMore()}>
              {t("retry")}
            </Button>
          </div>
        ) : transactions.length === 0 ? (
          <p className="text-muted-foreground text-center py-8">{t("empty")}</p>
        ) : (
          dateGroups.map(({ dateKey, items }) => (
            <div key={dateKey}>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-2 px-1">
                {dateKey}
              </p>
              <div className="rounded-2xl overflow-hidden border border-border/40 bg-card">
                {items.map((tx, index) => {
                  const isCash = (tx as SerializedTransaction & { isCash?: boolean }).isCash;
                  const typeVariant = cashTypeVariant(tx.type, Boolean(isCash));
                  const typeKey = cashTypeKey(tx.type, Boolean(isCash));
                  const typeLabel = t.has(typeKey) ? t(typeKey) : tx.type;
                  const symbol = isCash ? null : (tx.holding?.symbol ?? null);
                  const displayQuantity = getDisplayQuantity(tx, Boolean(isCash));
                  const qty = `${displayQuantity > 0 ? "+" : ""}${formatQuantity(displayQuantity, tx.holding?.assetType ?? "")}`;
                  // A backdated row's group header is its occurrence day, so
                  // the entry clock time would be misleading — omit it.
                  const time = tx.occurrenceDate
                    ? ""
                    : new Date(tx.createdAt).toLocaleTimeString(undefined, {
                        hour: "2-digit",
                        minute: "2-digit",
                      });
                  if (pendingDeleteIds.has(tx.id)) return null;
                  return (
                    <div key={tx.id}>
                      {index > 0 && <div className="h-px bg-border/60 mx-4" />}
                      <SwipeableTxRow
                        tx={tx}
                        typeLabel={typeLabel}
                        typeVariant={typeVariant}
                        symbol={symbol}
                        qty={qty}
                        time={time}
                        when={[dateKey, time].filter(Boolean).join(" ")}
                        onEdit={() => handleEditClick(tx)}
                        onDelete={() => handleDeleteTx(tx)}
                        tCommon={tCommon}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
        {hasMore && (
          <div className="flex flex-col items-center gap-2 pt-2">
            {loadError && transactions.length > 0 && (
              <p role="alert" className="text-sm text-muted-foreground">
                {t("loadFailed")}
              </p>
            )}
            <Button
              variant="secondary"
              onClick={() => nextCursor && void loadMore(nextCursor)}
              disabled={isLoadingMore}
            >
              {isLoadingMore
                ? t("loading")
                : loadError && transactions.length > 0
                  ? t("retry")
                  : t("loadMore")}
            </Button>
          </div>
        )}
      </CardContent>

      {isMobile ? mobileEditForm : desktopEditForm}
    </Card>
  );
}
