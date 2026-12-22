import { toast } from "sonner";

/**
 * Shows a "deleted" toast with Undo and runs `onCommit` when it closes.
 *
 * Exactly one of `onUndo` and `onCommit` runs, once: Sonner can report a close
 * after the action was clicked, and Undo stays clickable while a closed toast
 * fades, when the server may already have deleted the record.
 */
export function showUndoDeleteToast({
  message,
  undoLabel,
  onCommit,
  onUndo,
  duration = 5000,
  commitOnLeave = false,
}: {
  message: string;
  undoLabel: string;
  onCommit: () => void | Promise<void>;
  onUndo: () => void;
  duration?: number;
  /**
   * Commit when the document goes away while the toast is open. `onCommit` must
   * then use a `keepalive` request, or the browser cancels it with the page.
   */
  commitOnLeave?: boolean;
}): void {
  let settled = false;
  const settle = (run: () => void | Promise<void>) => {
    if (settled) return;
    settled = true;
    window.removeEventListener("pagehide", leave);
    void run();
  };
  const commit = () => settle(onCommit);
  // The listener lives as long as the toast, not the page that opened it: the
  // toast outlives an in-app navigation. pagehide and not beforeunload, which
  // can fire without the page leaving and is skipped by mobile browsers.
  const leave = () => {
    commit();
    // A page restored from the back/forward cache must not still offer Undo.
    toast.dismiss(id);
  };

  const id = toast(message, {
    duration,
    action: { label: undoLabel, onClick: () => settle(onUndo) },
    onAutoClose: commit,
    onDismiss: commit,
  });
  if (commitOnLeave) window.addEventListener("pagehide", leave);
}
