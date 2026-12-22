import { describe, expect, it, vi } from "vitest";
import { hasDueRule, waitUntilPosted } from "@/components/accounts/recurring-utils";

describe("hasDueRule", () => {
  // 17:00 UTC is already the next morning in Taiwan, whose calendar the rules follow.
  const now = new Date("2026-12-21T17:00:00.000Z");

  it.each([
    ["2026-12-22", true, true],
    ["2026-12-21", true, true],
    ["2026-12-23", true, false],
    ["2026-12-22", false, false],
  ])("next run %s, active %s -> %s", (nextRunDate, isActive, expected) => {
    expect(hasDueRule([{ nextRunDate, isActive }], now)).toBe(expected);
  });

  it("is false without rules", () => {
    expect(hasDueRule([], now)).toBe(false);
  });
});

describe("waitUntilPosted", () => {
  it("resolves true as soon as nothing is due", async () => {
    const isDue = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(waitUntilPosted(isDue, [0, 0, 0])).resolves.toBe(true);
    expect(isDue).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last delay, so a rule without a price does not poll forever", async () => {
    const isDue = vi.fn().mockResolvedValue(true);
    await expect(waitUntilPosted(isDue, [0, 0])).resolves.toBe(false);
    expect(isDue).toHaveBeenCalledTimes(2);
  });
});
