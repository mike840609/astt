"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";

// Results can mount after navigation, or already be on screen. Consume the
// request only once its row exists, so selecting the same result works again.
export function useCommandTarget(kind: "holding" | "stock" | "goal" | "transactions") {
  const focus = useSearchParams().get("focus");
  const target = focus?.startsWith(kind + "-") ? focus : null;
  useEffect(() => {
    if (!target) return;
    const row = document.getElementById(target);
    if (!row) return;
    const frame = requestAnimationFrame(() => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("focus") !== target || !row.isConnected) return;
      url.searchParams.delete("focus");
      window.history.replaceState(null, "", url);
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  });
  return target;
}
