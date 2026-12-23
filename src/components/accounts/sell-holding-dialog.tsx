"use client";

import { startTransition, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useOptionLabels } from "./use-option-labels";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox-field";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePrivacyMode } from "@/components/layout/privacy-mode-context";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { formatHoldingAmountInput, maskAmountInput, parseBoundedAmount } from "@/lib/amount-input";
import { assertOk, errorText } from "@/lib/api-error";
import { formatCurrency } from "@/lib/currencies";
import { getOptionDisplay } from "@/lib/options";
import { previewTradeCash } from "@/lib/trade-cash";
import { commitPendingDeletes } from "@/lib/undo-delete";
import type { SerializedAccountWithHoldings } from "@/lib/types";
import type { HoldingWithPrice } from "./holding-row";

const HIDDEN = "***";

/** The latest price in the holding's own currency, or blank when it can't be told. */
function latestPrice(
  { currentPrice, currentPriceCurrency, currency }: HoldingWithPrice,
  accountCurrency: string,
  rates: Record<string, number>,
): string {
  if (currentPrice === null || currentPrice <= 0) return "";
  if (currentPriceCurrency === currency) return formatHoldingAmountInput(currentPrice);
  const quoteRate = rates[`${currentPriceCurrency}_${accountCurrency}`];
  const holdingRate = rates[`${currency}_${accountCurrency}`];
  return quoteRate && holdingRate
    ? formatHoldingAmountInput((currentPrice * quoteRate) / holdingRate)
    : "";
}

export function SellHoldingDialog({
  holding,
  account,
  rates,
  onClose,
  onSuccess,
}: {
  holding: HoldingWithPrice;
  account: SerializedAccountWithHoldings;
  rates: Record<string, number>;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const t = useTranslations("sellHolding");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const isMobile = useIsMobile();
  const { privacyMode } = usePrivacyMode();
  const fieldId = useId();
  const isOption = holding.assetType === "OPTION";
  const symbol = getOptionDisplay(holding, useOptionLabels())?.short ?? holding.symbol;
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState(() => latestPrice(holding, account.currency, rates));
  const hasCash = account.type === "ASSET";
  const [toCash, setToCash] = useState(hasCash);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  // Contracts are whole; shares keep the 8 decimals they are stored with.
  const parsedQuantity = parseBoundedAmount(quantity.replaceAll(",", ""), isOption ? 0 : 8);
  const parsedPrice = parseBoundedAmount(unitPrice.replaceAll(",", ""), 8);
  const held = privacyMode ? HIDDEN : formatHoldingAmountInput(holding.quantity);
  const quantityError =
    parsedQuantity !== null && parsedQuantity > holding.quantity
      ? t("tooMany", { quantity: held })
      : submitted && !parsedQuantity
        ? t(isOption ? "contractsInvalid" : "quantityInvalid")
        : null;
  const priceError = submitted && !parsedPrice ? t("priceInvalid") : null;
  const proceeds = previewTradeCash(
    {
      quantity: parsedQuantity ?? NaN,
      unitPrice: parsedPrice ?? NaN,
      multiplier: isOption ? (holding.contractMultiplier ?? 100) : 1,
      currency: holding.currency,
    },
    account.currency,
    rates,
  );
  const noRate = toCash && proceeds.problem === "noRate";

  function handleAmount(set: (value: string) => void) {
    return (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = maskAmountInput(e.target.value);
      if (next !== null) set(next);
    };
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (!parsedQuantity || !parsedPrice || quantityError || noRate) return;
    setSaving(true);
    try {
      await commitPendingDeletes(account.id);
      const res = await fetch(`/api/accounts/${account.id}/holdings/sell`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: holding.id,
          quantity: parsedQuantity,
          unitPrice: parsedPrice,
          toCash,
        }),
      });
      await assertOk(res, tCommon("sessionExpired"));
      toast.success(t("sold", { symbol }));
      onClose();
      onSuccess();
      startTransition(() => {
        router.refresh();
      });
    } catch (error) {
      toast.error(errorText(error, t("failed")));
      setSaving(false);
    }
  }

  const title = t("title", { symbol });
  const form = (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={`${fieldId}-quantity`}>
          {t(isOption ? "labelContracts" : "labelQuantity")}
        </Label>
        <div className="flex gap-2">
          <Input
            id={`${fieldId}-quantity`}
            type="text"
            inputMode={isOption ? "numeric" : "decimal"}
            value={quantity}
            onChange={handleAmount(setQuantity)}
            aria-invalid={!!quantityError}
            aria-describedby={`${fieldId}-held${quantityError ? ` ${fieldId}-quantity-error` : ""}`}
            autoComplete="off"
            // "All" fills in the holding, which privacy mode keeps hidden.
            className={`h-11 min-w-0 flex-1 ${privacyMode ? "[-webkit-text-security:disc]" : ""}`}
          />
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => setQuantity(formatHoldingAmountInput(holding.quantity))}
          >
            {t("all")}
          </Button>
        </div>
        <p id={`${fieldId}-held`} className="text-xs text-muted-foreground tabular-nums">
          {t("held", { quantity: held })}
        </p>
        {quantityError && (
          <p id={`${fieldId}-quantity-error`} role="alert" className="text-xs text-destructive">
            {quantityError}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${fieldId}-price`}>
          {t(isOption ? "labelContractPrice" : "labelUnitPrice")}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id={`${fieldId}-price`}
            type="text"
            inputMode="decimal"
            value={unitPrice}
            onChange={handleAmount(setUnitPrice)}
            aria-invalid={!!priceError}
            aria-describedby={priceError ? `${fieldId}-price-error` : undefined}
            className="h-11 min-w-0 flex-1"
          />
          <span className="shrink-0 text-xs text-muted-foreground">{holding.currency}</span>
        </div>
        {priceError && (
          <p id={`${fieldId}-price-error`} role="alert" className="text-xs text-destructive">
            {priceError}
          </p>
        )}
      </div>

      {hasCash && (
        <CheckboxField
          label={t("toCash")}
          hint={toCash ? undefined : t("notToCashHint")}
          checked={toCash}
          onCheckedChange={setToCash}
        />
      )}
      <p className="text-sm tabular-nums" aria-live="polite">
        {proceeds.amount !== null
          ? t("proceeds", {
              amount: privacyMode ? HIDDEN : formatCurrency(proceeds.amount, account.currency),
            })
          : noRate && (
              <span className="text-destructive">
                {t("noRate", { from: holding.currency, to: account.currency })}
              </span>
            )}
      </p>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" className="min-h-11 md:min-h-8" onClick={onClose}>
          {tCommon("cancel")}
        </Button>
        <Button type="submit" className="min-h-11 md:min-h-8" disabled={saving || noRate}>
          {saving ? tCommon("saving") : t("sell")}
        </Button>
      </div>
    </form>
  );

  return isMobile ? (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <DrawerContent showCloseButton={false}>
        <DrawerHeader>
          <DrawerTitle>{title}</DrawerTitle>
        </DrawerHeader>
        <div className="px-4 pb-4">{form}</div>
      </DrawerContent>
    </Drawer>
  ) : (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
  );
}
