import { describe, expect, it } from "vitest";
import { parseBoundedAmount } from "@/lib/amount-input";
import { CLIENT_STORAGE_KEYS, clearPrivateClientData } from "@/lib/client-storage";
import { parseRate } from "@/components/projections/projection-math";

describe("manual projection assumptions", () => {
  it.each([
    "",
    " ",
    ".",
    "-",
    "-5000",
    "-0",
    "0.0000001",
    "1e5",
    "Infinity",
    "0xff",
    "1000000000000000",
  ])("rejects invalid input or storage data %j", (raw) => {
    expect(parseBoundedAmount(raw, 6)).toBeNull();
  });
  it.each([
    ["0", 0],
    ["0.0", 0],
    [".5", 0.5],
    ["100.", 100],
    ["1234.123456", 1234.123456],
  ] as const)("keeps an explicit %s override", (raw, expected) => {
    expect(parseBoundedAmount(raw, 6)).toBe(expected);
  });
  it("isolates overrides by user, currency and field", () => {
    const key = CLIENT_STORAGE_KEYS.projectionAmount;
    const savings = key("me", "USD", "savings");
    expect(savings).toBe("asset-tracker:v1:projection:me:USD:savings");
    expect(savings).not.toBe(key("other", "USD", "savings"));
    expect(savings).not.toBe(key("me", "TWD", "savings"));
    expect(savings).not.toBe(key("me", "USD", "expenses"));
  });
});

describe("remembered projection rates", () => {
  const slider = { min: 0, max: 15, step: 0.5 };

  it.each([
    ["5.5", 5.5],
    ["0", 0],
    ["15", 15],
  ])("restores %s", (raw, expected) => {
    expect(parseRate(raw, slider)).toBe(expected);
  });

  it.each([null, "", " ", "abc", "NaN", "Infinity", "-0.5", "15.5", "5.3"])(
    "ignores a value the slider cannot show: %s",
    (raw) => {
      expect(parseRate(raw, slider)).toBeNull();
    },
  );

  it("accepts every step of a 0.1 slider despite floating point", () => {
    for (let i = 10; i <= 80; i++) {
      expect(parseRate(String(i / 10), { min: 1, max: 8, step: 0.1 })).toBe(i / 10);
    }
  });
});

describe("clearing private data at sign-out", () => {
  it("removes the amounts of every user and keeps device preferences", () => {
    const values = new Map([
      [CLIENT_STORAGE_KEYS.projectionAmount("me", "USD", "savings"), "1234"],
      [CLIENT_STORAGE_KEYS.projectionAmount("other", "TWD", "expenses"), "5"],
      [CLIENT_STORAGE_KEYS.projectionRate("return"), "5.5"],
      [CLIENT_STORAGE_KEYS.density.current, "compact"],
      ["theme", "dark"],
    ]);
    clearPrivateClientData({
      get length() {
        return values.size;
      },
      key: (index) => [...values.keys()][index] ?? null,
      removeItem: (key) => values.delete(key),
    });
    expect([...values.keys()]).toEqual([
      "asset-tracker:v1:projection-rate:return",
      "asset-tracker:v1:density",
      "theme",
    ]);
  });
});
