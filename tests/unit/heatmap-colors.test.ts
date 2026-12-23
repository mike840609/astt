import { describe, expect, it } from "vitest";
import { fitTileLabel } from "@/lib/heatmap-colors";

describe("fitTileLabel", () => {
  it("keeps a name that fits", () => {
    expect(fitTileLabel("Firstrade", 100)).toBe("Firstrade");
    expect(fitTileLabel("台積電", 50)).toBe("台積電");
  });

  it("shortens Latin names to the tile width", () => {
    // 70 px hold 10 characters of 7 px, or 8 and the ellipsis.
    expect(fitTileLabel("Charles Schwab", 70)).toBe("Charles…");
  });

  it("counts Chinese characters at their full width", () => {
    // 80 px hold 7 characters of 11 px, or 6 and the ellipsis; 55 px hold 4 and it.
    expect(fitTileLabel("國泰世華銀行活期存款", 80)).toBe("國泰世華銀行…");
    expect(fitTileLabel("元大台灣50", 55)).toBe("元大台灣…");
  });
});
