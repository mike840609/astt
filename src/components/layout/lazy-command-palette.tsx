"use client";

import { Suspense, useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { SearchAccount } from "@/components/dashboard/quick-accounts";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { usePrivacyMode } from "./privacy-mode-context";

const DesktopCommandPaletteDialog = dynamic(
  () =>
    import("@/components/layout/desktop-command-palette").then(
      (m) => m.DesktopCommandPaletteDialog,
    ),
  { ssr: false },
);

const NAV_HREFS = [
  "/",
  "/accounts",
  "/goals",
  "/stocks",
  "/analysis",
  "/projections",
  "/history",
  "/settings",
] as const;

export type PaletteData = { accounts: Promise<SearchAccount[]>; userId: string };

export function LazyCommandPalette({ accounts, userId }: PaletteData) {
  const router = useRouter();
  const { togglePrivacyMode } = usePrivacyMode();
  const [view, setView] = useState<"search" | "shortcuts" | null>(null);
  const [, startTransition] = useTransition();
  const pendingGoTo = useRef(false);
  const goToTimeoutRef = useRef<number | null>(null);

  const triggerRefresh = useCallback(() => {
    window.dispatchEvent(new CustomEvent("prices:refresh"));
  }, []);
  const toggleSidebar = useCallback(() => {
    window.dispatchEvent(new CustomEvent("sidebar:toggle"));
  }, []);
  const triggerNewItem = useCallback(() => {
    window.dispatchEvent(new CustomEvent("new-item"));
  }, []);
  const triggerAddItem = useCallback(() => {
    window.dispatchEvent(new CustomEvent("add-item"));
  }, []);
  const navigateTo = useCallback(
    (href: string) => {
      startTransition(() => {
        router.push(href);
      });
    },
    [router],
  );

  useEffect(() => {
    const clearGoTo = () => {
      pendingGoTo.current = false;
      if (goToTimeoutRef.current !== null) {
        window.clearTimeout(goToTimeoutRef.current);
        goToTimeoutRef.current = null;
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (view || !window.matchMedia("(min-width: 768px)").matches) return;

      const target = event.target as HTMLElement | null;
      if (target?.closest("input,textarea,[contenteditable=true]")) return;
      const hasModifier = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      if (pendingGoTo.current && hasModifier) clearGoTo();

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setView("search");
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.code === "Semicolon") {
        event.preventDefault();
        togglePrivacyMode();
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.code === "Quote") {
        event.preventDefault();
        triggerRefresh();
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key === "\\") {
        event.preventDefault();
        toggleSidebar();
        return;
      }

      if (event.key === "?") {
        event.preventDefault();
        setView("shortcuts");
        return;
      }

      if (
        event.key.toLowerCase() === "n" &&
        !pendingGoTo.current &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey
      ) {
        triggerNewItem();
        return;
      }

      if (
        event.key.toLowerCase() === "i" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey
      ) {
        triggerAddItem();
        return;
      }

      if (!hasModifier && /^[1-8]$/.test(event.key)) {
        const href = NAV_HREFS[Number(event.key) - 1];
        if (href) {
          navigateTo(href);
        }
        return;
      }

      if (pendingGoTo.current) {
        clearGoTo();
        const key = event.key.toLowerCase();
        const href =
          key === "d"
            ? "/"
            : key === "a"
              ? "/accounts"
              : key === "g"
                ? "/goals"
                : key === "t"
                  ? "/stocks"
                  : key === "n"
                    ? "/analysis"
                    : key === "p"
                      ? "/projections"
                      : key === "h"
                        ? "/history"
                        : key === "s"
                          ? "/settings"
                          : null;
        if (href) {
          navigateTo(href);
        }
        return;
      }

      if (!hasModifier && event.key.toLowerCase() === "g") {
        pendingGoTo.current = true;
        if (goToTimeoutRef.current !== null) window.clearTimeout(goToTimeoutRef.current);
        goToTimeoutRef.current = window.setTimeout(() => {
          pendingGoTo.current = false;
          goToTimeoutRef.current = null;
        }, 900);
      }
    };

    const onOpen = (event: Event) =>
      setView(
        event instanceof CustomEvent && event.detail === "shortcuts" ? "shortcuts" : "search",
      );

    // The sidebar streams in and becomes interactive after this component. React
    // drops a click on it before that, so take the click in the capture phase.
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-open-command-palette]"))
        setView("search");
    };

    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("command-palette:open", onOpen);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("command-palette:open", onOpen);
      clearGoTo();
    };
  }, [
    view,
    navigateTo,
    togglePrivacyMode,
    triggerAddItem,
    triggerNewItem,
    triggerRefresh,
    toggleSidebar,
  ]);

  return view ? (
    <Suspense fallback={null}>
      <DesktopCommandPaletteDialog
        accounts={accounts}
        userId={userId}
        view={view}
        onViewChange={setView}
        onNavigate={navigateTo}
        onTogglePrivacy={togglePrivacyMode}
        onToggleSidebar={toggleSidebar}
        onRefreshPrices={triggerRefresh}
      />
    </Suspense>
  ) : null;
}
