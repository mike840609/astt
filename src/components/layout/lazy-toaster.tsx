"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";

const Toaster = dynamic(() => import("@/components/ui/sonner").then((m) => m.Toaster), {
  ssr: false,
});

export function LazyToaster() {
  const t = useTranslations("nav");
  return <Toaster containerAriaLabel={t("notifications")} />;
}
