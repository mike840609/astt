"use client";

import { startTransition, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { ApiError, assertOk, errorText } from "@/lib/api-error";
import type { SerializedAccountWithHoldings } from "@/lib/types";
import { commitPendingDeletes } from "@/lib/undo-delete";
import { AccountTypeFields } from "./account-type-fields";

export function EditAccountDialog({
  account,
  onClose,
}: {
  account: SerializedAccountWithHoldings;
  onClose: () => void;
}) {
  const router = useRouter();
  const t = useTranslations();
  const isMobile = useIsMobile();
  const nameId = useId();
  const [name, setName] = useState(account.name);
  const [type, setType] = useState(account.type);
  const [category, setCategory] = useState<string>(account.category);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Only what changed: an account saved with a mismatched category can then
    // still be renamed.
    const changes = {
      ...(name.trim() !== account.name && { name: name.trim() }),
      ...(type !== account.type && { type }),
      ...(category !== account.category && { category }),
    };
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      // The server only allows some types without holdings, and still counts one
      // whose delete is waiting. A new name does not depend on them.
      if (changes.type || changes.category) await commitPendingDeletes(account.id);
      const res = await fetch(`/api/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      // A 409 can also mean that the account changed in the meantime.
      const code = res.status === 409 && (await res.clone().json()).error?.code;
      if (code === "ACCOUNT_HAS_HOLDINGS") throw new ApiError(t("accountForm.hasHoldings"));
      await assertOk(res, t("common.sessionExpired"));
      toast.success(t("accountForm.updated"));
      onClose();
      startTransition(() => {
        router.refresh();
      });
    } catch (error) {
      toast.error(errorText(error, t("accountForm.updateFailed")));
      setSaving(false);
    }
  }

  const title = t("accountForm.editTitle");
  const form = (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={nameId}>{t("accountForm.labelName")}</Label>
        <Input
          id={nameId}
          className="pointer-coarse:min-h-11"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          required
        />
      </div>
      <div className="space-y-2">
        <AccountTypeFields
          type={type}
          category={category}
          onChange={(nextType, nextCategory) => {
            setType(nextType);
            setCategory(nextCategory);
          }}
        />
        <p className="text-xs text-muted-foreground">{t("accountForm.pastRecordsNote")}</p>
      </div>
      <div className="space-y-1 text-sm">
        <p className="font-medium">
          {t("accountForm.labelCurrency")} {account.currency}
        </p>
        <p className="text-xs text-muted-foreground">{t("accountForm.currencyFixedNote")}</p>
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" className="min-h-11 md:min-h-8" onClick={onClose}>
          {t("accountForm.cancel")}
        </Button>
        <Button type="submit" className="min-h-11 md:min-h-8" disabled={saving || !name.trim()}>
          {saving ? t("common.saving") : t("common.save")}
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
  );
}
