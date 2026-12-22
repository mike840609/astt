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

import { showUndoDeleteToast } from "@/lib/undo-delete";

function show(commitOnLeave?: boolean) {
  const onCommit = vi.fn();
  const onUndo = vi.fn();
  showUndoDeleteToast({ message: "Removed", undoLabel: "Undo", onCommit, onUndo, commitOnLeave });
  return { onCommit, onUndo, toast: h.options as ToastOptions };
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
    const { onCommit, onUndo, toast } = show(true);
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
    const { onCommit, toast } = show(true);
    leavePage();
    expect(onCommit).toHaveBeenCalledTimes(1);
    toast.onAutoClose();
    leavePage();
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("leaves page changes to callers that flush their own deletes", () => {
    const { onCommit } = show();
    leavePage();
    expect(onCommit).not.toHaveBeenCalled();
  });
});
