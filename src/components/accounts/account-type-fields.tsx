"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CATEGORIES_BY_TYPE, isCategoryOfType } from "@/lib/enums";

type AccountType = "ASSET" | "LIABILITY";

/** Type and category side by side; only categories of the chosen type are offered. */
export function AccountTypeFields({
  type,
  category,
  onChange,
}: {
  type: AccountType;
  category: string;
  onChange: (type: AccountType, category: string) => void;
}) {
  const t = useTranslations();
  const fieldId = useId();
  const typeId = `${fieldId}-type`;
  const categoryId = `${fieldId}-category`;

  function changeType(next: AccountType) {
    onChange(next, isCategoryOfType(category, next) ? category : CATEGORIES_BY_TYPE[next][0]);
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor={typeId}>{t("accountForm.labelType")}</Label>
        <Select value={type} onValueChange={(v) => v && changeType(v as AccountType)}>
          <SelectTrigger id={typeId} className="pointer-coarse:min-h-11">
            <SelectValue>
              {type === "ASSET" ? t("accountForm.optionAsset") : t("accountForm.optionLiability")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ASSET">{t("accountForm.optionAsset")}</SelectItem>
            <SelectItem value="LIABILITY">{t("accountForm.optionLiability")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label htmlFor={categoryId}>{t("accountForm.labelCategory")}</Label>
        <Select value={category} onValueChange={(v) => v && onChange(type, v)}>
          <SelectTrigger id={categoryId} className="pointer-coarse:min-h-11">
            <SelectValue>{t(`categories.${category}`)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {CATEGORIES_BY_TYPE[type].map((key) => (
              <SelectItem key={key} value={key}>
                {t(`categories.${key}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
