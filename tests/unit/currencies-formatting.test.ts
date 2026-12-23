import { describe, expect, it } from "vitest";
import { formatCurrency, formatPrice, formatQuantity, getCurrencySymbol } from "@/lib/currencies";

describe("currencies formatting", () => {
  describe("getCurrencySymbol", () => {
    it("returns correct symbols for known currencies", () => {
      expect(getCurrencySymbol("USD")).toBe("$");
      expect(getCurrencySymbol("EUR")).toBe("€");
      expect(getCurrencySymbol("TWD")).toBe("NT$");
      expect(getCurrencySymbol("UNKNOWN")).toBe("UNKNOWN");
    });
  });

  describe("formatCurrency", () => {
    it("defaults to 0 fraction digits for standard amounts (backward compatible)", () => {
      expect(formatCurrency(1250000, "USD")).toBe("$1,250,000");
      expect(formatCurrency(182.45, "USD")).toBe("$182");
      expect(formatCurrency(0, "USD")).toBe("$0");
      expect(formatCurrency(-5000, "USD")).toBe("-$5,000");
    });

    it("supports boolean compact flag (backward compatible)", () => {
      expect(formatCurrency(1000000, "USD", true)).toBe("$1M");
      expect(formatCurrency(1500000, "USD", { compact: true, maxDecimals: 1 })).toBe("$1.5M");
      expect(formatCurrency(500, "USD", true)).toBe("$500");
    });

    it.each([
      [1_500_000, "NT$1.5M", "NT$150萬", "NT$150万"],
      [1_499_999, "NT$1.5M", "NT$150萬", "NT$150万"],
      [2_071_992, "NT$2.07M", "NT$207萬", "NT$207万"],
      [12_345, "NT$12.3K", "NT$1.23萬", "NT$1.23万"],
      [123_456, "NT$123K", "NT$12.3萬", "NT$12.3万"],
      [123_000_000, "NT$123M", "NT$1.23億", "NT$1.23亿"],
      // Four digits before the unit take no more room than three and a zero.
      [12_345_678, "NT$12.3M", "NT$1235萬", "NT$1235万"],
      [-1_500_000, "-NT$1.5M", "-NT$150萬", "-NT$150万"],
      [9_876, "NT$9,876", "NT$9,876", "NT$9,876"],
    ])("shortens %d to three digits in each language", (amount, en, tw, cn) => {
      expect(formatCurrency(amount, "TWD", { compact: true, locale: "en-US" })).toBe(en);
      expect(formatCurrency(amount, "TWD", { compact: true, locale: "zh-TW" })).toBe(tw);
      expect(formatCurrency(amount, "TWD", { compact: true, locale: "zh-CN" })).toBe(cn);
    });

    it("keeps the symbol the rest of the app shows", () => {
      const options = { compact: true, locale: "zh-TW" };
      expect(formatCurrency(1_500_000, "USD", options)).toBe("$150萬");
      expect(formatCurrency(500, "USD", options)).toBe("$500");
      expect(formatCurrency(1_500_000, "CHF", options)).toBe("CHF\u00a0150萬");
    });

    it("supports explicit decimals option", () => {
      expect(formatCurrency(182.45, "USD", { decimals: 2 })).toBe("$182.45");
      expect(formatCurrency(182, "USD", { decimals: 2 })).toBe("$182.00");
      expect(formatCurrency(0.456, "USD", { minDecimals: 2, maxDecimals: 4 })).toBe("$0.456");
    });

    it("supports custom locale option", () => {
      const formatted = formatCurrency(1250.5, "USD", { decimals: 2, locale: "de-DE" });
      // In German locale: 1.250,50 $ or 1.250,50 USD
      expect(formatted).toMatch(/1\.250,50/);
    });

    it("falls back gracefully when Intl throws", () => {
      expect(formatCurrency(100, "INVALID_CURRENCY_CODE")).toBe("INVALID_CURRENCY_CODE 100");
    });
  });

  describe("formatPrice", () => {
    it("formats standard equity prices (>= 100) with 2 decimal places", () => {
      expect(formatPrice(182.45, "USD")).toBe("$182.45");
      expect(formatPrice(182, "USD")).toBe("$182.00");
      expect(formatPrice(1250.8, "USD")).toBe("$1,250.80");
    });

    it("formats mid-range prices (1 <= price < 100) with 2 to 4 decimal places", () => {
      expect(formatPrice(3.5, "USD")).toBe("$3.50");
      expect(formatPrice(3.4567, "USD")).toBe("$3.4567");
      expect(formatPrice(2.3, "USD")).toBe("$2.30");
    });

    it("formats micro prices / crypto / penny stocks (< 1) with up to 6 decimal places without truncation to 0", () => {
      expect(formatPrice(0.45, "USD")).toBe("$0.45");
      expect(formatPrice(0.0456, "USD")).toBe("$0.0456");
      expect(formatPrice(0.001234, "USD")).toBe("$0.001234");
    });

    it("keeps sub-cent crypto prices visible up to the 8 decimals PriceCache stores", () => {
      expect(formatPrice(0.0000004, "USD")).toBe("$0.0000004");
      expect(formatPrice(0.00001234, "USD")).toBe("$0.00001234");
      expect(formatPrice(0.00000001, "USD")).toBe("$0.00000001");
    });

    it("handles zero, null, and undefined values cleanly", () => {
      expect(formatPrice(0, "USD")).toBe("$0.00");
      expect(formatPrice(null, "USD")).toBe("—");
      expect(formatPrice(undefined, "USD")).toBe("—");
    });

    it("formats non-USD currencies correctly", () => {
      expect(formatPrice(500.5, "TWD")).toBe("NT$500.50");
      expect(formatPrice(120.75, "EUR")).toBe("€120.75");
    });
  });

  describe("formatQuantity", () => {
    it("shows the stored quantity, up to 8 decimals, without padding", () => {
      expect(formatQuantity(0.0044, "STOCK")).toBe("0.0044");
      expect(formatQuantity(100.5, "STOCK")).toBe("100.5");
      expect(formatQuantity(1000, "ETF")).toBe("1,000");
      expect(formatQuantity(1, "CRYPTO")).toBe("1");
      expect(formatQuantity(0.12345678, "CRYPTO")).toBe("0.12345678");
      expect(formatQuantity(-0.00000001, "CRYPTO")).toBe("-0.00000001");
    });

    it("shows options as whole contracts", () => {
      expect(formatQuantity(5, "OPTION")).toBe("5");
      expect(formatQuantity(1200, "OPTION")).toBe("1,200");
    });

    // The transaction list prints cash rows through the same helper.
    it("keeps two decimals for cash amounts, which have no asset type", () => {
      expect(formatQuantity(10.5, "")).toBe("10.50");
      expect(formatQuantity(-50000, "")).toBe("-50,000.00");
    });
  });
});
