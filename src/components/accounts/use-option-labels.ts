import { useLocale, useTranslations } from "next-intl";
import type { OptionLabels } from "@/lib/options";

/** Words and date format for an option contract in the app language. */
export function useOptionLabels(): OptionLabels {
  const t = useTranslations("optionBuilder");
  return { locale: useLocale(), call: t("call"), put: t("put") };
}
