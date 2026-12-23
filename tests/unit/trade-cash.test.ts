import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheTag: vi.fn(), cacheLife: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { previewTradeCash } from "@/lib/trade-cash";
import { tradeCashAmount } from "@/lib/services/balance";
import { ratesInto } from "@/lib/services/exchange-rate-service";

const known = new Map([
  ["USD_TWD", 32.37],
  ["USD_JPY", 157.2],
]);

describe("the cash a trade moves", () => {
  it.each([
    { quantity: 1.5, unitPrice: 100, currency: "USD" },
    { quantity: 0.12345678, unitPrice: 1999.99, currency: "JPY" },
    { quantity: 2, unitPrice: 3.05, currency: "USD", multiplier: 100 },
    { quantity: 10, unitPrice: 580, currency: "TWD" },
  ])("is previewed as the server will store it: $quantity x $unitPrice $currency", (trade) => {
    const { amount } = previewTradeCash(trade, "TWD", ratesInto(known, ["TWD"]));
    const stored = tradeCashAmount(trade, "TWD", known);
    expect(amount).toBeGreaterThan(0);
    expect(amount).toBeCloseTo(Number(stored), 6);
  });

  it("is never guessed for an unknown exchange rate", () => {
    const trade = { quantity: 1, unitPrice: 1, currency: "KRW" };
    const rates = ratesInto(known, ["TWD"]);
    expect(rates).not.toHaveProperty("KRW_TWD");
    expect(previewTradeCash(trade, "TWD", rates)).toEqual({ amount: null, problem: "noRate" });
    expect(tradeCashAmount(trade, "TWD", known)).toBeNull();
  });

  it.each([
    { quantity: NaN, unitPrice: 1 },
    { quantity: 1, unitPrice: NaN },
    { quantity: 0, unitPrice: 1 },
  ])("waits for both numbers", (numbers) => {
    expect(previewTradeCash({ ...numbers, currency: "TWD" }, "TWD", {})).toEqual({
      amount: null,
      problem: "incomplete",
    });
  });
});
