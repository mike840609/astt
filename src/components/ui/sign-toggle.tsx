"use client";

import type { RefObject } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { toggleAmountSign } from "@/lib/amount-input";

/** ± button next to an amount that may be negative: the iPhone decimal keypad has no minus. */
export function SignToggle({
  value,
  onChange,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const t = useTranslations("common");
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="size-11 shrink-0 md:size-8 pointer-coarse:size-11"
      aria-label={t("negativeAmount")}
      aria-pressed={value.startsWith("-")}
      // Pressing must not move focus out of the input, which would close the keypad.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onChange(toggleAmountSign(value));
        inputRef.current?.focus();
      }}
    >
      <span aria-hidden="true" className="text-base leading-none">
        ±
      </span>
    </Button>
  );
}
