import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ToastOptions = {
  action: { onClick: () => void };
  onAutoClose: () => void;
  onDismiss: () => void;
};

// Sonner needs a DOM. Keep the options it receives and call them as Sonner does.
const h = vi.hoisted(() => ({ options: null as unknown }));
vi.mock("sonner", () => ({
  toast: Object.assign(
    (_message: string, options: ToastOptions) => {
      h.options = options;
      return "toast-1";
    },
    { dismiss: () => (h.options as ToastOptions).onDismiss() },
  ),
}));

import { commitPendingDeletes, showUndoDeleteToast, signOutAfterDeletes } from "@/lib/undo-delete";

function show({
  accountId = "a",
  onCommit = vi.fn<(signal?: AbortSignal) => Promise<boolean>>(async () => true),
} = {}) {
  const onUndo = vi.fn();
  const onDeleted = vi.fn();
  showUndoDeleteToast({
    message: "Removed",
    undoLabel: "Undo",
    accountId,
    notSaved: "Not saved",
    onCommit,
    onDeleted,
    onUndo,
  });
  return { onCommit, onDeleted, onUndo, toast: h.options as ToastOptions };
}
const leavePage = () => window.dispatchEvent(new Event("pagehide"));

describe("showUndoDeleteToast", () => {
  beforeEach(() => vi.stubGlobal("window", new EventTarget()));
  afterEach(() => vi.unstubAllGlobals());

  it("commits when the toast closes", () => {
    const { onCommit, onUndo, toast } = show();
    toast.onAutoClose();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("never commits after Undo", () => {
    const { onCommit, onUndo, toast } = show();
    toast.action.onClick();
    toast.onDismiss();
    leavePage();
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("ignores Undo once the delete was sent (the button is clickable while the toast fades)", () => {
    const { onCommit, onUndo, toast } = show();
    toast.onAutoClose();
    toast.action.onClick();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("commits exactly once when the page goes away first", () => {
    const { onCommit, toast } = show();
    leavePage();
    expect(onCommit).toHaveBeenCalledTimes(1);
    toast.onAutoClose();
    leavePage();
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe("commitPendingDeletes", () => {
  beforeEach(() => vi.stubGlobal("window", new EventTarget()));
  afterEach(() => vi.unstubAllGlobals());

  it("waits for the delete before the next save", async () => {
    let finish!: (deleted: boolean) => void;
    const onCommit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const { onUndo, toast } = show({ onCommit });
    const order: string[] = [];
    const save = commitPendingDeletes("a").then(() => order.push("save"));
    await vi.waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    order.push("deleted");
    finish(true);
    await save;
    expect(order).toEqual(["deleted", "save"]);
    // The toast was closed with it; a late click must not bring the row back.
    toast.action.onClick();
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("waits for a delete whose toast has already closed", async () => {
    let finish!: (deleted: boolean) => void;
    const { toast } = show({ onCommit: vi.fn(() => new Promise((r) => (finish = r))) });
    toast.onAutoClose();
    const saved = vi.fn();
    const save = commitPendingDeletes("a").then(saved);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(saved).not.toHaveBeenCalled();
    finish(true);
    await save;
    expect(saved).toHaveBeenCalled();
  });

  it("stops the save when the delete fails, once", async () => {
    show({ onCommit: vi.fn(async () => false) });
    await expect(commitPendingDeletes("a")).rejects.toThrow("Not saved");
    await expect(commitPendingDeletes("a")).resolves.toBeUndefined();
  });

  it("leaves other accounts and undone deletes alone", async () => {
    const other = show({ accountId: "b" });
    const undone = show();
    undone.toast.action.onClick();
    await commitPendingDeletes("a");
    expect(other.onCommit).not.toHaveBeenCalled();
    expect(undone.onCommit).not.toHaveBeenCalled();
    // Without an account: every one of them, before signing out.
    await commitPendingDeletes();
    expect(other.onCommit).toHaveBeenCalledTimes(1);
  });
});

describe("signOutAfterDeletes", () => {
  beforeEach(() => vi.stubGlobal("window", new EventTarget()));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("deletes first and does not refresh, which would renew the session", async () => {
    const waiting = show();
    const sent = show({ accountId: "b" });
    sent.toast.onAutoClose();
    const signOut = vi.fn(async () => {});
    await signOutAfterDeletes(signOut);
    expect(waiting.onCommit).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith(false);
    expect(waiting.onDeleted).not.toHaveBeenCalled();
    expect(sent.onDeleted).not.toHaveBeenCalled();
    // Otherwise the page is refreshed.
    const usual = show();
    await commitPendingDeletes("a");
    expect(usual.onDeleted).toHaveBeenCalledTimes(1);
  });

  it("signs out although deletes failed, all of them in one press", async () => {
    const failing = [1, 2].map(() => show({ onCommit: vi.fn(async () => false) }));
    const last = show();
    const signOut = vi.fn(async () => {});
    await signOutAfterDeletes(signOut);
    for (const { onCommit } of [...failing, last]) expect(onCommit).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("stops waiting for a delete without an answer and drops its late answer", async () => {
    vi.useFakeTimers();
    let signal!: AbortSignal;
    // As fetch does: pending until it is aborted.
    const stalled = show({
      onCommit: vi.fn(
        (s?: AbortSignal) =>
          new Promise<boolean>((resolve) => {
            signal = s!;
            signal.addEventListener("abort", () => resolve(false));
          }),
      ),
    });
    const quick = show({ accountId: "b" });
    const signOut = vi.fn(async () => expect(signal.aborted).toBe(true));
    const done = signOutAfterDeletes(signOut);
    await vi.advanceTimersByTimeAsync(2_900);
    expect(signOut).not.toHaveBeenCalled();
    // It did not hold up the other one.
    expect(quick.onCommit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(signOut).toHaveBeenCalledExactlyOnceWith(true);
    expect(stalled.onDeleted).not.toHaveBeenCalled();
  });

  it("refreshes the page after all when signing out fails", async () => {
    const deleted = show();
    const failed = show({ onCommit: vi.fn(async () => false) });
    const offline = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(signOutAfterDeletes(offline)).rejects.toThrow("Failed to fetch");
    expect(deleted.onDeleted).toHaveBeenCalledTimes(1);
    expect(failed.onDeleted).not.toHaveBeenCalled();
    // The next sign-out starts afresh.
    const signOut = vi.fn(async () => {});
    await signOutAfterDeletes(signOut);
    expect(signOut).toHaveBeenCalledWith(false);
  });
});
