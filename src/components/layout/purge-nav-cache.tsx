"use client";

import { useEffect } from "react";
import { clearPrivateClientData } from "@/lib/client-storage";
import { purgeNavCache } from "@/lib/nav-cache";

/**
 * Reaching /login (or /demo/expired, where a new demo starts without /login)
 * means this session is over. The service worker's
 * navigation cache holds fully rendered pages with real balances in them, so it
 * has to be dropped here — a server-action sign-out soft-navigates, which never
 * reaches the worker's own fetch handler. Amounts kept in Web Storage go too.
 */
export function PurgeNavCache() {
  useEffect(() => {
    void purgeNavCache();
    try {
      clearPrivateClientData(localStorage);
    } catch {
      // Storage can be unavailable in private browsing.
    }
  }, []);

  return null;
}
