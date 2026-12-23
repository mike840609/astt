import { toast } from "sonner";
import { ApiError } from "@/lib/api-error";

interface PendingDelete {
  accountId: string;
  notSaved: string;
  /** Sends the delete now, or waits for one already sent. True once it is deleted. */
  commit: () => Promise<boolean>;
  /** Do not refresh the page after the delete. */
  skipRefresh: () => void;
}

/** Deletes that wait for their toast to close, or for the server. Oldest first. */
const pendingDeletes = new Set<PendingDelete>();

/**
 * Carries out the account's pending deletes (every account's without an id) and
 * waits for them. Call it before anything else that is saved on the account: the
 * server still counts the deleted record, and a delete that arrives after the
 * save would change what was just saved. Throws when a delete failed, which has
 * shown its own error by then, so that the save does not go on top of it.
 */
export async function commitPendingDeletes(accountId?: string): Promise<void> {
  for (const pending of [...pendingDeletes]) {
    if (accountId !== undefined && pending.accountId !== accountId) continue;
    if (!(await pending.commit())) throw new ApiError(pending.notSaved);
  }
}

/**
 * Signs out once every pending delete is done: afterwards the server refuses them.
 * Stays signed in when one failed, or its message would be gone with the page.
 */
export async function signOutAfterDeletes(signOut: () => Promise<unknown>): Promise<void> {
  // A refresh still running during the sign-out would answer with a renewed session
  // cookie, and so sign the user in again.
  for (const pending of pendingDeletes) pending.skipRefresh();
  try {
    await commitPendingDeletes();
  } catch {
    return;
  }
  await signOut();
}

/**
 * Shows a "deleted" toast with Undo and runs `onCommit` when it closes, when the
 * document goes away, or when `commitPendingDeletes` asks for it.
 *
 * Exactly one of `onUndo` and `onCommit` runs, once: Sonner can report a close
 * after the action was clicked, and Undo stays clickable while a closed toast
 * fades, when the server may already have deleted the record.
 */
export function showUndoDeleteToast({
  message,
  undoLabel,
  accountId,
  notSaved,
  onCommit,
  onDeleted,
  onUndo,
  duration = 5000,
}: {
  message: string;
  undoLabel: string;
  accountId: string;
  /** Why a save that had to wait for this delete was not carried out. */
  notSaved: string;
  /**
   * Resolves to whether the record is deleted; shows its own error if not. Needs a
   * `keepalive` request, or the browser cancels it when the page goes away.
   */
  onCommit: () => Promise<boolean>;
  /** Refreshes what the page shows. Not called when the user is signing out. */
  onDeleted: () => void;
  onUndo: () => void;
  duration?: number;
}): void {
  let result: Promise<boolean> | null = null;
  const settle = (run: () => Promise<boolean>) => {
    if (result) return result;
    window.removeEventListener("pagehide", leave);
    result = run().finally(() => pendingDeletes.delete(pending));
    return result;
  };
  let refresh = true;
  const run = async () => {
    const deleted = await onCommit();
    if (deleted && refresh) onDeleted();
    return deleted;
  };
  const commit = () => void settle(run);
  // A delete that no longer waits for the toast must not still offer Undo, also
  // not on a page restored from the back/forward cache.
  const commitNow = () => {
    const deleted = settle(run);
    toast.dismiss(id);
    return deleted;
  };
  // The listener lives as long as the toast, not the page that opened it: the
  // toast outlives an in-app navigation. pagehide and not beforeunload, which
  // can fire without the page leaving and is skipped by mobile browsers.
  const leave = () => void commitNow();
  const pending: PendingDelete = {
    accountId,
    notSaved,
    commit: commitNow,
    skipRefresh: () => {
      refresh = false;
    },
  };

  const id = toast(message, {
    duration,
    action: {
      label: undoLabel,
      onClick: () =>
        void settle(async () => {
          onUndo();
          return true;
        }),
    },
    onAutoClose: commit,
    onDismiss: commit,
  });
  pendingDeletes.add(pending);
  window.addEventListener("pagehide", leave);
}
