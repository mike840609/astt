"use client";

import { useCallback, useState } from "react";
import { signOut } from "next-auth/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { signedOutPath } from "@/lib/signed-out-path";
import { signOutAfterDeletes } from "@/lib/undo-delete";

// The menu that started it can be gone while the sign-out still runs.
let running = false;

/** Sign-out for a menu: it closes at once, so a toast shows that it is working. */
export function useSignOut() {
  const t = useTranslations("common");
  const [signingOut, setSigningOut] = useState(false);

  const start = useCallback(async () => {
    if (running) return;
    running = true;
    setSigningOut(true);
    const id = toast.loading(t("signingOut"));
    try {
      await signOutAfterDeletes((deleteUnconfirmed) =>
        signOut({ callbackUrl: signedOutPath(deleteUnconfirmed) }),
      );
      // The browser is loading /login now; keep showing it until then.
    } catch {
      toast.error(t("signOutFailed"), { id });
      setSigningOut(false);
      running = false;
    }
  }, [t]);

  return { signingOut, signOut: start };
}
