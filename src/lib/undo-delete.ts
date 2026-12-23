import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-error";

interface PendingDelete {
  accountId: string;
  notSaved: string;
  /** Sends the delete now, or waits for one already sent. True once it is deleted. */
  commit: () => Promise<boolean>;
  /** Gives up on an answer that has not come; the browser then ignores it. */
  abort: () => void;
  /** Puts off refreshing the page after the delete, until `releaseRefresh`. */
  holdRefresh: () => void;
  releaseRefresh: () => void;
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

/** Long enough for a normal delete, short enough that nobody walks away from it. */
const SIGN_OUT_WAIT_MS = 3000;

/**
 * Carries out every pending delete and then signs out, whatever became of them: an
 * open session on a shared computer is worse than a delete that did not happen.
 * `signOut` is told when one of them failed or did not answer in time.
 */
export async function signOutAfterDeletes(
  signOut: (deleteUnconfirmed: boolean) => Promise<unknown>,
): Promise<void> {
  const deletes = [...pendingDeletes];
  // Every response renews the session cookie. One that arrives after the sign-out
  // would sign the user in again: a refresh, or the answer to a late delete.
  for (const pending of deletes) pending.holdRefresh();
  const results = Promise.all(deletes.map((pending) => pending.commit()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false[]>((resolve) => {
    timer = setTimeout(() => resolve([false]), SIGN_OUT_WAIT_MS);
  });
  const deleted = await Promise.race([results, timeout]);
  clearTimeout(timer);
  for (const pending of deletes) pending.abort();
  try {
    await signOut(!deleted.every(Boolean));
  } catch (error) {
    // The redirect of a server action is a success.
    unstable_rethrow(error);
    // Still signed in, so show what the finished deletes changed.
    for (const pending of deletes) pending.releaseRefresh();
    throw error;
  }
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
   * `keepalive` request, or the browser cancels it when the page goes away, and has
   * to pass on the signal.
   */
  onCommit: (signal: AbortSignal) => Promise<boolean>;
  /** Refreshes what the page shows. Not called while the user is signing out. */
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
  const controller = new AbortController();
  let held = false;
  let refreshDue = false;
  const refresh = () => {
    if (held || !refreshDue) return;
    refreshDue = false;
    onDeleted();
  };
  const run = async () => {
    const deleted = await onCommit(controller.signal);
    refreshDue = deleted;
    refresh();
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
    abort: () => controller.abort(),
    holdRefresh: () => {
      held = true;
    },
    releaseRefresh: () => {
      held = false;
      refresh();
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
