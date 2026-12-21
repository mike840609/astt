import { describe, expect, it } from "vitest";
import { parseProjectionAmount } from "@/components/projections/projection-amount";
import { CLIENT_STORAGE_KEYS } from "@/lib/client-storage";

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
    expect(parseProjectionAmount(raw)).toBeNull();
  });
  it.each([
    ["0", 0],
    ["0.0", 0],
    [".5", 0.5],
    ["100.", 100],
    ["1234.123456", 1234.123456],
  ] as const)("keeps an explicit %s override", (raw, expected) => {
    expect(parseProjectionAmount(raw)).toBe(expected);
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
