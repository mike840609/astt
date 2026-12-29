import { describe, it, expect, vi } from "vitest";
import {
  compareTransactionsDesc,
  isBackdated,
  effectiveTransactionTime,
  formatTransactionDateKey,
  groupTransactionsByDate,
} from "@/lib/transaction-dates";

// The account ledger shows cash rows on their effective date
// (occurrenceDate ?? createdAt) — the same fallback the analysis pipeline
// uses since PR #499 — so a backdated entry surfaces on its real day (#500).

describe("effectiveTransactionTime", () => {
  it("prefers occurrenceDate over createdAt", () => {
    const tx = {
      id: "a",
      createdAt: "2026-07-03T14:32:00.000Z",
      occurrenceDate: "2026-06-01T00:00:00.000Z",
    };
    expect(effectiveTransactionTime(tx)).toBe(Date.parse("2026-06-01T00:00:00.000Z"));
  });

  it("falls back to createdAt when occurrenceDate is null or missing", () => {
    expect(
      effectiveTransactionTime({
        id: "a",
        createdAt: "2026-07-03T14:32:00.000Z",
        occurrenceDate: null,
      }),
    ).toBe(Date.parse("2026-07-03T14:32:00.000Z"));
    expect(effectiveTransactionTime({ id: "a", createdAt: "2026-07-03T14:32:00.000Z" })).toBe(
      Date.parse("2026-07-03T14:32:00.000Z"),
    );
  });
});

describe("compareTransactionsDesc", () => {
  it("moves a backdated entry behind newer effective dates", () => {
    const backdated = {
      id: "new-entry",
      createdAt: "2026-07-03T10:00:00.000Z",
      occurrenceDate: "2026-03-01T00:00:00.000Z",
    };
    const older = { id: "older", createdAt: "2026-07-01T09:00:00.000Z", occurrenceDate: null };
    const sorted = [backdated, older].sort(compareTransactionsDesc);
    expect(sorted.map((t) => t.id)).toEqual(["older", "new-entry"]);
  });

  it("breaks effective-date ties by createdAt then id, newest first", () => {
    const a = { id: "a", createdAt: "2026-07-01T09:00:00.000Z" };
    const b = { id: "b", createdAt: "2026-07-01T12:00:00.000Z" };
    const c = { id: "c", createdAt: "2026-07-01T12:00:00.000Z" };
    expect([a, b, c].sort(compareTransactionsDesc).map((t) => t.id)).toEqual(["c", "b", "a"]);
  });
});

describe("formatTransactionDateKey", () => {
  it("shares formatters across local and backdated entries in a loaded page", () => {
    const perDate = vi.spyOn(Date.prototype, "toLocaleDateString");
    let constructors = 0;
    vi.stubGlobal(
      "Intl",
      Object.assign(Object.create(Intl), {
        DateTimeFormat: new Proxy(Intl.DateTimeFormat, {
          construct(target, args) {
            constructors++;
            return Reflect.construct(target, args);
          },
        }),
      }),
    );
    try {
      const labels = Array.from({ length: 20 }, (_, i) =>
        formatTransactionDateKey(
          {
            id: String(i),
            createdAt: "2026-06-02T12:00:00Z",
            occurrenceDate: i % 2 ? "2026-06-01T00:00:00Z" : null,
          },
          "en-GB",
        ),
      );
      expect(labels.filter((date) => date === "1 Jun 2026")).toHaveLength(10);
      expect(constructors + perDate.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      perDate.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["2026-03-08", "Mar 8, 2026"],
    ["2026-11-01", "Nov 1, 2026"],
    ["2026-01-01", "Jan 1, 2026"],
    ["2024-02-29", "Feb 29, 2024"],
  ])("preserves the calendar day %s across DST and calendar boundaries", (day, label) => {
    expect(
      formatTransactionDateKey(
        { id: "boundary", createdAt: "2026-10-04T01:00:00Z", occurrenceDate: `${day}T00:00:00Z` },
        "en-US",
      ),
    ).toBe(label);
  });

  it("formats an occurrenceDate in UTC so the calendar day never shifts", () => {
    // UTC midnight would render as the previous day in any UTC-negative zone
    // if formatted in local time; pinning to UTC keeps the stored day.
    const tx = {
      id: "a",
      createdAt: "2026-07-03T14:32:00.000Z",
      occurrenceDate: "2026-06-01T00:00:00.000Z",
    };
    expect(formatTransactionDateKey(tx, "en-US")).toBe("Jun 1, 2026");
  });

  it("uses createdAt when there is no occurrenceDate", () => {
    const tx = { id: "a", createdAt: "2026-07-03T12:00:00.000Z", occurrenceDate: null };
    const expected = new Date(tx.createdAt).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    expect(formatTransactionDateKey(tx, "en-US")).toBe(expected);
  });
});

describe("ledger date groups", () => {
  it("groups by displayed day when a UTC occurrence falls between two local days", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      const rows = [
        { id: "late", createdAt: "2026-06-02T06:30:00Z" },
        { id: "early", createdAt: "2026-06-02T07:30:00Z" },
        { id: "dated", createdAt: "2026-06-05T20:00:00Z", occurrenceDate: "2026-06-02T00:00:00Z" },
      ];
      const groups = groupTransactionsByDate(rows, "en-GB");
      expect(groups.map((group) => group.dateKey)).toEqual(["2 Jun 2026", "1 Jun 2026"]);
      expect(groups.map((group) => group.items.map(({ tx }) => tx.id))).toEqual([
        ["early", "dated"],
        ["late"],
      ]);
      // The entry with an explicit day still belongs first without a later local trade.
      expect(groupTransactionsByDate([rows[0], rows[2]], "en-GB")[0].dateKey).toBe("2 Jun 2026");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("merges backdated pages by occurrence day without showing the entry time", () => {
    const late = {
      id: "b",
      createdAt: "2026-06-15T11:56:00Z",
      occurrenceDate: "2026-06-01T00:00:00Z",
    };
    const early = { ...late, id: "a", createdAt: "2026-06-11T04:00:00Z" };
    const local = { id: "c", createdAt: new Date(2026, 5, 10, 14, 3).toISOString() };
    const input = [late, local, early];
    const groups = groupTransactionsByDate(input, "en-GB");
    expect(groups.map((group) => group.dateKey)).toEqual(["10 Jun 2026", "1 Jun 2026"]);
    expect(groups.map((group) => group.items)).toEqual([
      [{ tx: local, time: "14:03" }],
      [
        { tx: late, time: "" },
        { tx: early, time: "" },
      ],
    ]);
    expect(input.map((tx) => tx.id)).toEqual(["b", "c", "a"]);
  });

  it("keeps the clock in the chosen language when the browser locale differs", () => {
    const tx = { id: "a", createdAt: new Date(2026, 5, 3, 19, 45).toISOString() };
    const groups = groupTransactionsByDate([tx], "en-US");
    expect(groups[0].items[0].time).toBe("07:45 PM");
  });
});

describe("isBackdated", () => {
  const now = new Date(2026, 6, 20, 12, 0); // 2026-07-20 local noon

  it("true for a date before local today", () => {
    expect(isBackdated("2026-07-19", now)).toBe(true);
    expect(isBackdated("2025-12-31", now)).toBe(true);
  });

  it("false for today, future, and empty input", () => {
    expect(isBackdated("2026-07-20", now)).toBe(false);
    expect(isBackdated("2026-07-21", now)).toBe(false);
    expect(isBackdated("", now)).toBe(false);
  });
});
