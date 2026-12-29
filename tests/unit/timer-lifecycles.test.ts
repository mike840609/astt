import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getFreshnessClockSnapshot,
  refreshFreshnessClock,
  scheduleCooldownEnd,
  subscribeToFreshnessClock,
} from "@/lib/timer-lifecycles";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("watchlist refresh cooldown", () => {
  it("only updates the button when the full cooldown has elapsed", () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    const onEnd = vi.fn();
    const until = Date.now() + 15_000;
    // Rendering the refreshed watchlist may delay the effect.
    vi.advanceTimersByTime(250);
    scheduleCooldownEnd(until, onEnd);

    vi.advanceTimersByTime(14_749);
    expect(onEnd).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a stale deadline before starting a longer retry", () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    const onEnd = vi.fn();
    const stop = scheduleCooldownEnd(Date.now() + 2_000, onEnd);
    stop();
    scheduleCooldownEnd(Date.now() + 30_000, onEnd);
    vi.advanceTimersByTime(29_999);
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("releases a cooldown that elapsed before the effect ran", () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    const onEnd = vi.fn();
    scheduleCooldownEnd(Date.now() - 1, onEnd);
    vi.advanceTimersByTime(0);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("freshness clock", () => {
  it("shares one clock and updates all subscribers promptly", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T00:00:00Z"));
    vi.stubGlobal("window", globalThis);
    const first = vi.fn();
    const second = vi.fn();

    const stopFirst = subscribeToFreshnessClock(first);
    const stopSecond = subscribeToFreshnessClock(second);
    expect(vi.getTimerCount()).toBe(2);

    vi.advanceTimersByTime(0);
    expect(getFreshnessClockSnapshot()).toBe(Date.parse("2026-08-23T00:00:00Z"));
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30_000);
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);

    refreshFreshnessClock();
    expect(first).toHaveBeenCalledTimes(3);
    expect(second).toHaveBeenCalledTimes(3);

    stopFirst();
    stopSecond();
    expect(vi.getTimerCount()).toBe(0);
  });
});
