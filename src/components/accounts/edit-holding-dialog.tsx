"use client";

import { useId, useState, startTransition } from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { CheckboxField } from "@/components/ui/checkbox-field";
import { toast } from "sonner";
import { commitPendingDeletes } from "@/lib/undo-delete";
import { useTranslations } from "next-intl";
import { assertOk, errorText } from "@/lib/api-error";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { useDiscardGuard } from "@/hooks/use-discard-guard";
import { DiscardConfirmDialog } from "@/components/discard-confirm-dialog";
import type { SerializedHolding } from "@/lib/types";

import { getOptionDisplay } from "@/lib/options";
import { useOptionLabels } from "./use-option-labels";
import {
  maskAmountInput,
  parseAmountInput,
  formatAmountInput,
  formatHoldingAmountInput,
} from "@/lib/amount-input";

const ASSET_TYPES = ["STOCK", "ETF", "CRYPTO", "MUTUAL_FUND", "BOND", "OTHER"] as const;

export function EditHoldingDialog({
  open,
  onClose,
  holding,
  accountId,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  holding: SerializedHolding;
  accountId: string;
  onSuccess?: () => void;
}) {
  const router = useRouter();
  const t = useTranslations("editHolding");
  const tForm = useTranslations("quickAddHolding");
  const tOption = useTranslations("optionBuilder");
  const tCommon = useTranslations("common");
  // Links each <Label> to its control so the visible text is the accessible name.
  const fieldId = useId();
  const [loading, setLoading] = useState(false);
  const [quantity, setQuantity] = useState(() =>
    holding.assetType === "OPTION"
      ? formatAmountInput(Number(holding.quantity), 0)
      : formatHoldingAmountInput(Number(holding.quantity)),
  );
  const [name, setName] = useState(holding.name);
  const [assetType, setAssetType] = useState<
    "STOCK" | "ETF" | "CRYPTO" | "MUTUAL_FUND" | "BOND" | "OTHER" | "OPTION"
  >(holding.assetType);
  const isOption = holding.assetType === "OPTION";
  const [isSplit, setIsSplit] = useState(false);
  const enteredQuantity = parseAmountInput(quantity);
  // Closing a position (0) is a sale, never a split.
  const quantityChanged = enteredQuantity > 0 && enteredQuantity !== holding.quantity;
  const optionDisplay = getOptionDisplay(holding, useOptionLabels());
  const isMobile = useIsMobile();
  const isDirty =
    parseAmountInput(quantity) !== holding.quantity ||
    name !== holding.name ||
    assetType !== holding.assetType;
  const { confirmOpen, setConfirmOpen, requestClose, confirmDiscard } = useDiscardGuard(
    isDirty,
    onClose,
  );

  function handleQuantityChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = maskAmountInput(e.target.value);
    if (next !== null) setQuantity(next);
  }

  function handleQuantityBlur() {
    const val = quantity.replace(/,/g, "");
    if (!val) return;
    const parsed = isOption ? parseInt(val, 10) : parseAmountInput(val);
    if (isNaN(parsed)) return;
    setQuantity(isOption ? formatAmountInput(parsed, 0) : formatHoldingAmountInput(parsed));
  }

  // Reset form when holding changes
  function resetToHolding() {
    setQuantity(String(holding.quantity));
    setName(holding.name);
    setAssetType(holding.assetType);
    setIsSplit(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);

    const parsedQty = parseAmountInput(quantity);
    const minAllowed = isOption ? 0 : Number.MIN_VALUE;
    if (isNaN(parsedQty) || parsedQty < minAllowed) {
      toast.error(isOption ? t("quantityNonNegative") : t("quantityPositive"));
      setLoading(false);
      return;
    }

    // Build update payload — only send changed fields
    const updates: Record<string, unknown> = { id: holding.id };
    if (parsedQty !== holding.quantity) updates.quantity = parsedQty;
    if (quantityChanged && isSplit) updates.isSplit = true;
    if (name !== holding.name) updates.name = name;
    if (assetType !== holding.assetType) updates.assetType = assetType;

    // Nothing changed
    if (Object.keys(updates).length === 1) {
      onClose();
      setLoading(false);
      return;
    }

    try {
      await commitPendingDeletes(accountId);
      const res = await fetch(`/api/accounts/${accountId}/holdings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });

      await assertOk(res, tCommon("sessionExpired"));

      toast.success(t("updated"));
      onClose();
      if (onSuccess) onSuccess();
      startTransition(() => {
        router.refresh();
      });
    } catch (error) {
      toast.error(errorText(error, t("updateFailed")));
    } finally {
      setLoading(false);
    }
  }

  const formBody = (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Symbol display (read-only) */}
      <div className="flex items-center gap-3 rounded-lg border bg-muted/50 p-3">
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold">
              {optionDisplay ? optionDisplay.short : holding.symbol}
            </span>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
              {holding.currency || "USD"}
            </Badge>
          </div>
          {optionDisplay && (
            <p className="text-xs text-muted-foreground mt-0.5">{optionDisplay.long}</p>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={resetToHolding}
          className="min-h-11 md:min-h-7 text-xs text-muted-foreground"
        >
          {t("reset")}
        </Button>
      </div>

      {!isOption && (
        <>
          {/* Name */}
          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-name`}>{tForm("labelName")}</Label>
            <Input
              id={`${fieldId}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tForm("placeholderName")}
              required
              className="min-h-11 md:min-h-8"
            />
          </div>

          {/* Asset Type */}
          <div className="space-y-2">
            <Label htmlFor={`${fieldId}-asset-type`}>{tForm("labelAssetType")}</Label>
            <select
              id={`${fieldId}-asset-type`}
              value={assetType}
              onChange={(e) => setAssetType(e.target.value as typeof assetType)}
              className="flex h-9 min-h-11 w-full md:min-h-9 rounded-lg border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {ASSET_TYPES.map((value) => (
                <option key={value} value={value}>
                  {tForm(`assetTypes.${value}`)}
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      {/* Quantity */}
      <div className="space-y-2">
        <Label htmlFor={`${fieldId}-quantity`} className="text-base font-medium">
          {isOption ? tOption("numContracts") : tForm("labelShares")}
        </Label>
        <Input
          id={`${fieldId}-quantity`}
          type="text"
          inputMode={isOption ? "numeric" : "decimal"}
          value={quantity}
          onChange={handleQuantityChange}
          onBlur={handleQuantityBlur}
          placeholder={isOption ? tOption("placeholderContracts") : tForm("placeholderShares")}
          required
          className="text-lg h-12"
        />
        {isOption && <p className="text-xs text-muted-foreground">{t("closeHint")}</p>}
      </div>

      {quantityChanged && (
        <div className="space-y-1">
          <CheckboxField
            label={t("isSplit")}
            hint={t("isSplitHint")}
            checked={isSplit}
            onCheckedChange={setIsSplit}
          />
          <p className="text-xs text-muted-foreground">{t("tradeHint")}</p>
        </div>
      )}

      <div className="flex justify-end gap-2 pt-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-11 md:min-h-8"
          onClick={requestClose}
        >
          {tCommon("cancel")}
        </Button>
        <Button type="submit" className="min-h-11 md:min-h-8" disabled={loading}>
          {loading ? tCommon("saving") : t("save")}
        </Button>
      </div>
    </form>
  );

  const discardGuard = (
    <DiscardConfirmDialog
      open={confirmOpen}
      onOpenChange={setConfirmOpen}
      onDiscard={confirmDiscard}
    />
  );

  if (isMobile) {
    return (
      <>
        <Drawer open={open} onOpenChange={(o) => !o && requestClose()}>
          <DrawerContent showCloseButton={false}>
            <DrawerHeader>
              <DrawerTitle>{t("title")}</DrawerTitle>
            </DrawerHeader>
            <div className="px-4 pb-4">{formBody}</div>
          </DrawerContent>
        </Drawer>
        {discardGuard}
      </>
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && requestClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
          </DialogHeader>
          {formBody}
        </DialogContent>
      </Dialog>
      {discardGuard}
    </>
  );
}
