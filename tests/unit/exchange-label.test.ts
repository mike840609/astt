import { describe, expect, it } from "vitest";
import { isUsEquityExchange } from "@/lib/calendar-earnings";
import { exchangeLabel } from "@/lib/exchange-label";

describe("exchangeLabel", () => {
  it.each([
    "NasdaqGS",
    "NasdaqGM",
    "NasdaqCM",
    "NASDAQ",
    " Nasdaq ",
    "NMS",
    "ngm",
    "NCM",
    "Nasdaq Global Select Market",
    "Nasdaq Capital Market",
    "Nasdaq Global Market",
  ])("displays %s as NASDAQ", (name) => {
    expect(exchangeLabel(name)).toBe("NASDAQ");
    expect(isUsEquityExchange(name)).toBe(true);
  });

  it.each(["Nasdaq Stockholm", "NASDAQ OMX", "NYSE", "Taiwan", ""])("keeps %s distinct", (name) =>
    expect(exchangeLabel(name)).toBe(name),
  );
});
