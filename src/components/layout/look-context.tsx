"use client";

import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { CLIENT_STORAGE_KEYS, readClientStorage, writeClientStorage } from "@/lib/client-storage";

/** "plain" draws sections with rules. "classic" keeps cards, shadows and gradients. */
export type Look = "plain" | "classic";

const LOOKS: Look[] = ["plain", "classic"];
const STORAGE_KEY = CLIENT_STORAGE_KEYS.look;

const LookContext = createContext<{
  look: Look;
  isReady: boolean;
  setLook: (look: Look) => void;
}>({ look: "plain", isReady: false, setLook: () => {} });

// The bootstrap script in the root layout sets the same attribute before first paint.
function applyLook(look: Look) {
  if (look === "classic") document.documentElement.dataset.look = look;
  else delete document.documentElement.dataset.look;
}

/** A look changes surfaces only. Layout and content are the same in both. */
export function LookProvider({ children }: { children: React.ReactNode }) {
  const [look, setLookState] = useState<Look>("plain");
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    const stored = readClientStorage(localStorage, STORAGE_KEY, LOOKS) ?? "plain";
    applyLook(stored);
    startTransition(() => {
      setIsReady(true);
      setLookState(stored);
    });
  }, []);

  const setLook = useCallback((next: Look) => {
    writeClientStorage(localStorage, STORAGE_KEY, next);
    applyLook(next);
    startTransition(() => setLookState(next));
  }, []);

  const value = useMemo(() => ({ look, isReady, setLook }), [look, isReady, setLook]);

  return <LookContext.Provider value={value}>{children}</LookContext.Provider>;
}

export function useLook() {
  return useContext(LookContext);
}
