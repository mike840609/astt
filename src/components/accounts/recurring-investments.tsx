"use client";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { commitPendingDeletes } from "@/lib/undo-delete";
import { assertOk, errorText } from "@/lib/api-error";
import { formatCurrency } from "@/lib/currencies";
import { maskAmountInput, parseAmountInput, formatAmountInput } from "@/lib/amount-input";
import { RECURRING_FREQUENCIES } from "@/lib/enums";
import { localToday } from "@/lib/utils";
import { HoldingSearch, type SearchResult } from "./holding-search";
import type { SerializedRecurringInvestment } from "@/lib/types";
import { formatRunDate } from "./recurring-utils";
import { RecurringRowMenu } from "./recurring-row-menu";
import { currentBackfillPlan, RecurringBackfill } from "./recurring-backfill";

type Rule = SerializedRecurringInvestment;

export function RecurringInvestments({
  accountId,
  currency,
  isDemo = false,
  refreshTrigger,
  onChange,
}: {
  accountId: string;
  currency: string;
  isDemo?: boolean;
  refreshTrigger?: number;
  onChange?: () => void;
}) {
  const { privacyMode } = usePrivacyMode();
  const t = useTranslations("recurringInvest");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const isMobile = useIsMobile();

  const [rules, setRules] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Rule | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Form state
  const [selected, setSelected] = useState<SearchResult | null>(null);
  const [amount, setAmount] = useState("");
  const [frequency, setFrequency] = useState<Rule["frequency"]>("MONTHLY");
  const [startDate, setStartDate] = useState(localToday());
  const [endDate, setEndDate] = useState("");
  const [note, setNote] = useState("");
  const [backfill, setBackfill] = useState(false);
  // Only creating a rule posts past periods, and the Demo never posts.
  const asksBackfill = dialogOpen && !editing && !isDemo;
  const plan = useMemo(
    () => (asksBackfill ? currentBackfillPlan({ startDate, endDate, frequency }) : null),
    [asksBackfill, startDate, endDate, frequency],
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounts/${accountId}/recurring-investments`);
      if (!res.ok) throw new Error(`recurring rules ${res.status}`);
      const json = (await res.json()) as { data: { rules: Rule[] } };
      setRules(json.data.rules);
      setLoadError(false);
    } catch {
      // Keep what was loaded: an empty list would read as "no rules" and invite a duplicate.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (refreshTrigger) void load();
  }, [refreshTrigger, load]);

  function resetForm() {
    setSelected(null);
    setAmount("");
    setFrequency("MONTHLY");
    setStartDate(localToday());
    setEndDate("");
    setNote("");
    setBackfill(false);
  }

  function openAdd() {
    setEditing(null);
    resetForm();
    setDialogOpen(true);
  }

  function openEdit(rule: Rule) {
    setEditing(rule);
    // Symbol is fixed for an existing rule; show it as read-only context.
    setSelected({
      symbol: rule.symbol,
      name: rule.name,
      exchange: "",
      type: rule.assetType,
      currency: rule.holdingCurrency,
    });
    setAmount(formatAmountInput(rule.amount, 2));
    setFrequency(rule.frequency);
    setStartDate(rule.startDate);
    setEndDate(rule.endDate ?? "");
    setNote(rule.note ?? "");
    setDialogOpen(true);
  }

  function handleAmountChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = maskAmountInput(e.target.value);
    if (next !== null) setAmount(next);
  }

  function handleAmountBlur() {
    const raw = amount.replace(/,/g, "");
    if (!raw) return;
    const parsed = parseAmountInput(raw);
    if (!isNaN(parsed)) setAmount(formatAmountInput(parsed, 2));
  }

  async function handleSave() {
    const parsedAmount = parseAmountInput(amount.replace(/,/g, ""));
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      toast.error(t("amountInvalid"));
      return;
    }
    if (!editing && !selected) {
      toast.error(t("selectSymbolFirst"));
      return;
    }
    setSubmitting(true);
    try {
      await commitPendingDeletes(accountId);
      let res: Response;
      if (editing) {
        // Symbol/asset are immutable on edit — only schedule + amount change.
        res = await fetch(`/api/accounts/${accountId}/recurring-investments/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: parsedAmount,
            frequency,
            startDate,
            endDate: endDate || null,
            note: note || null,
          }),
        });
      } else {
        res = await fetch(`/api/accounts/${accountId}/recurring-investments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: selected!.symbol,
            name: selected!.name,
            assetType: selected!.type,
            holdingCurrency: selected!.currency,
            amount: parsedAmount,
            frequency,
            startDate,
            endDate: endDate || null,
            note: note || null,
            ...(plan ? { backfill } : {}),
          }),
        });
      }
      await assertOk(res, tCommon("sessionExpired"));
      toast.success(editing ? t("updateSuccess") : t("createSuccess"));
      setDialogOpen(false);
      await load();
      onChange?.();
    } catch (error) {
      toast.error(errorText(error, editing ? t("updateFailed") : t("createFailed")));
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleActive(rule: Rule) {
    try {
      await commitPendingDeletes(accountId);
      const res = await fetch(`/api/accounts/${accountId}/recurring-investments/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !rule.isActive }),
      });
      await assertOk(res, tCommon("sessionExpired"));
      await load();
      onChange?.();
    } catch (error) {
      toast.error(errorText(error, t("updateFailed")));
    }
  }

  // Styled AlertDialog instead of window.confirm, like every other delete.
  const [pendingDelete, setPendingDelete] = useState<Rule | null>(null);

  async function handleDelete(rule: Rule) {
    setPendingDelete(null);
    try {
      const res = await fetch(`/api/accounts/${accountId}/recurring-investments/${rule.id}`, {
        method: "DELETE",
      });
      await assertOk(res, tCommon("sessionExpired"));
      toast.success(t("deleteSuccess"));
      await load();
      onChange?.();
    } catch (error) {
      toast.error(errorText(error, t("deleteFailed")));
    }
  }

  const formBody = (
    <div className="min-w-0 space-y-4">
      {editing || selected ? (
        <div className="space-y-2">
          <Label>{t("labelSymbol")}</Label>
          <div className="flex items-center gap-2 rounded-md border border-input bg-muted/30 px-3 min-h-11 md:min-h-9">
            <span className="font-mono font-semibold text-sm shrink-0">{selected?.symbol}</span>
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
              {selected?.name}
            </span>
            {!editing && (
              <button
                type="button"
                aria-label={tCommon("edit")}
                className="-mr-2 ml-auto inline-flex h-11 w-11 md:h-7 md:w-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                onClick={() => setSelected(null)}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <HoldingSearch
          onSelect={(r) => setSelected(r)}
          label={t("labelSymbol")}
          allowedTypes={["STOCK", "ETF", "CRYPTO", "MUTUAL_FUND", "BOND"]}
        />
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="ri-amount">{t("labelAmount")}</Label>
          <div className="flex items-center gap-2">
            <Input
              id="ri-amount"
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={handleAmountChange}
              onBlur={handleAmountBlur}
              className="min-w-0 flex-1 min-h-11 md:min-h-8"
            />
            <span className="text-xs text-muted-foreground shrink-0">{currency}</span>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="ri-frequency">{t("labelFrequency")}</Label>
          <Select
            value={frequency}
            onValueChange={(v) => v && setFrequency(v as Rule["frequency"])}
          >
            <SelectTrigger id="ri-frequency" className="w-full min-h-11 md:min-h-8">
              <SelectValue>{t(`freq${frequency}` as Parameters<typeof t>[0])}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {RECURRING_FREQUENCIES.map((f) => (
                <SelectItem key={f} value={f}>
                  {t(`freq${f}` as Parameters<typeof t>[0])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="ri-start">{t("labelStartDate")}</Label>
          <Input
            id="ri-start"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="min-h-11 md:min-h-8"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ri-end">{t("labelEndDate")}</Label>
          <Input
            id="ri-end"
            type="date"
            value={endDate}
            min={startDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="min-h-11 md:min-h-8"
          />
        </div>
      </div>
      {plan && (
        <RecurringBackfill
          plan={plan}
          amount={amount}
          currency={currency}
          atTodaysPrice
          value={backfill}
          onChange={setBackfill}
        />
      )}
      <div className="space-y-2">
        <Label htmlFor="ri-note">{t("labelNote")}</Label>
        <Input
          id="ri-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="min-h-11 md:min-h-8"
        />
      </div>
      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
        <Button
          variant="outline"
          className="min-h-11 md:min-h-8"
          onClick={() => setDialogOpen(false)}
        >
          {tCommon("cancel")}
        </Button>
        <Button className="min-h-11 md:min-h-8" onClick={handleSave} disabled={submitting}>
          {submitting ? tCommon("saving") : tCommon("save")}
        </Button>
      </div>
    </div>
  );

  const dialogTitle = editing ? t("editTitle") : t("addTitle");

  const mobileForm = (
    <Drawer open={dialogOpen} onOpenChange={(open) => !open && setDialogOpen(false)}>
      <DrawerContent showCloseButton={false}>
        <DrawerHeader>
          <DrawerTitle>{dialogTitle}</DrawerTitle>
        </DrawerHeader>
        <div className="px-4 pb-4">{formBody}</div>
      </DrawerContent>
    </Drawer>
  );

  const desktopForm = (
    <Dialog open={dialogOpen} onOpenChange={(open) => !open && setDialogOpen(false)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
        </DialogHeader>
        {formBody}
      </DialogContent>
    </Dialog>
  );

  return (
    <section aria-label={t("sectionLabel")}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <h3 className="text-sm font-medium">{t("sectionLabel")}</h3>
        <Button
          size="sm"
          variant="ghost"
          className="min-h-11 md:min-h-7 -mr-2 px-2 text-primary hover:text-primary"
          onClick={openAdd}
        >
          <Plus className="h-4 w-4 mr-1" />
          {t("add")}
        </Button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted-foreground"
        >
          <p>{t("loadFailed")}</p>
          <Button
            size="sm"
            variant="secondary"
            className="min-h-11 md:min-h-7"
            onClick={() => void load()}
          >
            {tCommon("retry")}
          </Button>
        </div>
      )}
      {loading ? (
        <div className="h-10 rounded-xl bg-muted/40 animate-pulse" />
      ) : rules.length === 0 ? (
        !loadError && <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="overflow-hidden border-t divide-y divide-border/50 classic:rounded-xl classic:border classic:border-border/50">
          {rules.map((rule) => {
            const ended = rule.endDate !== null && rule.nextRunDate > rule.endDate;
            const inactive = !rule.isActive || ended;
            return (
              <li
                key={rule.id}
                className={`flex items-center gap-3 py-3 classic:bg-card classic:px-3.5 ${inactive ? "opacity-55" : ""}`}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="font-mono font-semibold text-sm">{rule.symbol}</span>
                    <span className="text-sm tabular-nums">
                      {privacyMode ? "***" : formatCurrency(rule.amount, currency)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {t(`freq${rule.frequency}` as Parameters<typeof t>[0])}
                    </span>
                    {ended ? (
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 rounded-sm">
                        {t("ended")}
                      </Badge>
                    ) : !rule.isActive ? (
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 rounded-sm">
                        {t("paused")}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 truncate">
                    {!inactive
                      ? t("nextRun", { date: formatRunDate(rule.nextRunDate, locale) })
                      : null}
                    {!privacyMode && rule.note ? `${!inactive ? " · " : ""}${rule.note}` : ""}
                  </p>
                </div>
                <RecurringRowMenu
                  ariaLabel={tCommon("recurringActionsFor", { name: rule.symbol })}
                  ended={ended}
                  isActive={rule.isActive}
                  labels={{
                    edit: tCommon("edit"),
                    pause: t("pause"),
                    resume: t("resume"),
                    delete: tCommon("delete"),
                  }}
                  onEdit={() => openEdit(rule)}
                  onToggle={() => void toggleActive(rule)}
                  onDelete={() => setPendingDelete(rule)}
                />
              </li>
            );
          })}
        </ul>
      )}

      {isMobile ? mobileForm : desktopForm}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteConfirm")}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => pendingDelete && void handleDelete(pendingDelete)}
            >
              {tCommon("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
