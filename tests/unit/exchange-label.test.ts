import { describe, expect, it } from "vitest";
import { exchangeLabel } from "@/lib/exchange-label";

describe("exchangeLabel", () => {
  it.each(["NasdaqGS", "NasdaqGM", "NasdaqCM", "NASDAQ", " Nasdaq "])(
    "displays %s as NASDAQ",
    (name) => expect(exchangeLabel(name)).toBe("NASDAQ"),
  );

  it.each(["Nasdaq Stockholm", "NASDAQ OMX", "NYSE", "Taiwan", ""])("keeps %s distinct", (name) =>
    expect(exchangeLabel(name)).toBe(name),
  );
});
