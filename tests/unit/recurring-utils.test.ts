import { describe, expect, it, vi } from "vitest";
import { dueRules, watchDueRules } from "@/components/accounts/recurring-utils";

describe("dueRules", () => {
  // 17:00 UTC is already the next morning in Taiwan, whose calendar the rules follow.
  const now = new Date("2026-12-21T17:00:00.000Z");

  it.each([
    ["2026-12-22", true, true],
    ["2026-12-21", true, true],
    ["2026-12-23", true, false],
    ["2026-12-22", false, false],
  ])("next run %s, active %s -> %s", (nextRunDate, isActive, expected) => {
    const rule = { id: "r", nextRunDate, isActive };
    expect(dueRules([rule], now)).toEqual(expected ? [`r ${nextRunDate}`] : []);
  });
});

describe("watchDueRules", () => {
  const poll = (...results: (string[] | null)[]) => {
    const fn = vi.fn<() => Promise<string[] | null>>();
    for (const result of results) fn.mockResolvedValueOnce(result);
    return fn.mockResolvedValue(results.at(-1)!);
  };

  it("reports a post and stops as soon as nothing is due", async () => {
    const onPosted = vi.fn();
    const next = poll(["a 1"], []);
    await watchDueRules(["a 1"], next, onPosted, [0, 0, 0]);
    expect(next).toHaveBeenCalledTimes(2);
    expect(onPosted).toHaveBeenCalledTimes(1);
  });

  it("reports a post while another rule stays due, and does not poll without an end", async () => {
    const onPosted = vi.fn();
    const next = poll(["stuck 1", "a 1"], ["stuck 1"]);
    await watchDueRules(["stuck 1", "a 1"], next, onPosted, [0, 0, 0, 0]);
    expect(next).toHaveBeenCalledTimes(4);
    expect(onPosted).toHaveBeenCalledTimes(1);
  });

  it("reports each occurrence of a rule that is catching up", async () => {
    const onPosted = vi.fn();
    await watchDueRules(["a 1"], poll(["a 2"], ["a 3"], []), onPosted, [0, 0, 0]);
    expect(onPosted).toHaveBeenCalledTimes(3);
  });

  it("keeps watching after a check that failed", async () => {
    const onPosted = vi.fn();
    await watchDueRules(["a 1"], poll(null, []), onPosted, [0, 0]);
    expect(onPosted).toHaveBeenCalledTimes(1);
  });
});
