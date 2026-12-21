import type { NetWorthSummary } from "@/lib/types";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en-US",
}));
// Render the disclosure inline so the assertions include its normally portalled rows.
vi.mock("@/components/dashboard/detail-popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/dashboard/detail-popover")>()),
  DetailPopover: ({ trigger, children }: { trigger: ReactNode; children: ReactNode }) =>
    createElement(
      "div",
      null,
      createElement("button", { "data-testid": "delta-trigger" }, trigger),
      createElement("dl", null, children),
    ),
}));
const privacy = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/components/layout/privacy-mode-context", () => ({
  usePrivacyMode: () => ({ privacyMode: privacy.enabled }),
}));
vi.mock("@/components/layout/density-context", () => ({
  useDensity: () => ({ density: "comfortable" }),
}));

import { BalanceComposition } from "@/components/dashboard/balance-composition";
import { NetWorthCard } from "@/components/dashboard/net-worth-card";

const summary = {
  totalAssets: 100,
  totalLiabilities: 20,
  netWorth: 80,
  baseCurrency: "USD",
  currencyExposure: [],
  accounts: [{ type: "ASSET", id: "a" }],
} as unknown as NetWorthSummary;

describe("NetWorthCard secondary currency", () => {
  beforeEach(() => {
    privacy.enabled = false;
  });

  it("renders all three totals in the selected secondary currency", () => {
    const html = renderToStaticMarkup(
      createElement(NetWorthCard, { summary, secondaryCurrency: "JPY", secondaryRate: 150 }),
    );

    expect(html).toContain("¥12,000");
    expect(html).toContain("¥15,000");
    expect(html).toContain("¥3,000");
  });

  it("renders no secondary totals when disabled", () => {
    const html = renderToStaticMarkup(createElement(NetWorthCard, { summary }));

    expect(html).not.toContain("¥");
  });

  it("labels unavailable secondary rates without inventing a total", () => {
    const html = renderToStaticMarkup(
      createElement(NetWorthCard, { summary, secondaryCurrency: "JPY" }),
    );

    expect(html.match(/— JPY/g)).toHaveLength(3);
  });

  it("masks secondary totals in privacy mode", () => {
    privacy.enabled = true;
    const html = renderToStaticMarkup(
      createElement(NetWorthCard, { summary, secondaryCurrency: "JPY", secondaryRate: 150 }),
    );

    expect(html.match(/\*\*\*/g)).toHaveLength(6);
    expect(html).not.toContain("¥");
  });

  it("labels the static shares and provides account counts on mobile and desktop", () => {
    const html = renderToStaticMarkup(createElement(NetWorthCard, { summary }));
    expect(html).toContain(">USD<");
    expect(html.match(/accountCount/g)).toHaveLength(2);
    expect(html).toContain("83.3%");
    expect(html).not.toMatch(/<details|<summary|<button/);
    expect(html).not.toContain("sinceSnapshot");
  });

  it.each([80, 80.001, 79.999])(
    "shows a neutral change when both values round to zero from %s",
    (previousNetWorth) => {
      const html = renderToStaticMarkup(createElement(NetWorthCard, { summary, previousNetWorth }));
      expect(html).toContain('title="$0"');
      expect(html).toContain(">0.00%<");
      expect(html).toContain("hero-mesh-neutral");
      expect(html).toContain("lucide-minus");
      expect(html).not.toMatch(/[+-](?:\$0|0\.00%)/);
    },
  );

  it.each([
    [80.25, "-$0.25", "-0.31%", "negative"],
    [79.75, "+$0.25", "+0.31%", "positive"],
    [80.5, "-$1", "-0.62%", "negative"],
    [-80, "+$160", "+200.00%", "positive"],
  ] as const)(
    "keeps visible changes from %s directional",
    (previousNetWorth, amount, percentage, direction) => {
      const html = renderToStaticMarkup(createElement(NetWorthCard, { summary, previousNetWorth }));
      expect(html).toContain(`title="${amount}"`);
      expect(html).toContain(`>${percentage}<`);
      expect(html).toContain(`hero-mesh-${direction}`);
    },
  );

  it("keeps a visible loss when only the percentage rounds to zero", () => {
    const html = renderToStaticMarkup(
      createElement(NetWorthCard, {
        summary: { ...summary, netWorth: 99_999 },
        previousNetWorth: 100_000,
      }),
    );
    expect(html).toContain('title="-$1"');
    expect(html).toContain(">0.00%<");
    expect(html).toContain("hero-mesh-negative");
  });

  it("does not imply a measurable percentage from a zero baseline", () => {
    const html = renderToStaticMarkup(
      createElement(NetWorthCard, { summary, previousNetWorth: 0 }),
    );
    expect(html).not.toContain("delta-trigger");
    expect(html).toContain("hero-mesh-neutral");
  });

  it.each([
    [0.25, "+$0.25"],
    [-0.25, "-$0.25"],
  ] as const)(
    "shows a small account adjustment of %s in the comparison details",
    (adjustment, expected) => {
      const html = renderToStaticMarkup(
        createElement(NetWorthCard, {
          summary,
          previousNetWorth: 80,
          snapshotValue: 80 - adjustment,
        }),
      );
      expect(html).toContain(">adjustment</dt>");
      expect(html).toContain(`>${expected}</dd>`);
      expect(html).toContain("$0 (0.00%)");
      expect(html).not.toMatch(/[+-]\$0</);
    },
  );

  it("normalizes negative fractional balances and suppresses sub-cent adjustment noise", () => {
    const html = renderToStaticMarkup(
      createElement(NetWorthCard, {
        summary: { ...summary, netWorth: -0.001 },
        previousNetWorth: -0.25,
        snapshotValue: -0.251,
      }),
    );
    const details = html.split("<dl>")[1];
    expect(details).not.toContain(">adjustment<");
    expect(details).toContain(">-$0.25</dd>");
    expect(details).toContain(">$0</dd>");
    expect(details).not.toMatch(/[+-]\$0</);
  });

  it.each([60, 100])(
    "masks change and direction but retains the snapshot row for a baseline of %i",
    (previousNetWorth) => {
      privacy.enabled = true;
      const html = renderToStaticMarkup(
        createElement(NetWorthCard, {
          summary,
          previousNetWorth,
          previousSnapshotDate: "2026-01-02T00:00:00Z",
        }),
      );
      expect(html).toContain("sinceSnapshot");
      expect(html).toContain("hero-mesh-neutral");
      expect(html.match(/\*\*\*/g)).toHaveLength(5);
      expect(html).not.toMatch(/[%$]|hero-mesh-(positive|negative)|title=/);
    },
  );
});

describe("asset and liability composition", () => {
  function render(assets: number, liabilities: number, privacy = false) {
    return renderToStaticMarkup(
      createElement(BalanceComposition, { assets, liabilities, privacy }),
    );
  }

  it("shows only the complementary shares with accessible labels", () => {
    const html = render(65191, 1081);
    expect(html).toContain("98.4%");
    expect(html).toContain("1.6%");
    expect(html).not.toContain("1.66%");
    expect(html).toContain(">assets</dt>");
    expect(html).toContain(">liabilities</dt>");
  });

  it("keeps the shares complementary when liabilities exceed assets", () => {
    const html = render(100, 150);
    expect(html).toContain("40%");
    expect(html).toContain("60%");
    expect(html).not.toContain("150%");
  });

  it.each([
    [0, 50],
    [50, 0],
  ])("shows both shares for a single nonzero side %i and %i", (assets, liabilities) => {
    const html = render(assets, liabilities);
    expect(html).toContain("100%");
    expect(html).toContain(">0%</dd>");
    expect(html).not.toMatch(/NaN|∞|Infinity/);
  });

  it.each([
    [0, 0],
    [-10, 20],
    [30, -5],
  ])("skips invalid shares for %i and %i", (assets, liabilities) => {
    expect(render(assets, liabilities)).not.toMatch(/%|width:|NaN|∞|Infinity/);
  });

  it("does not round small balances away", () => {
    const html = render(100000, 1);
    expect(html).toContain("&lt;0.1%");
    expect(html).toContain("&gt;99.9%");
  });

  it("leaves no value or bar width in private markup", () => {
    const html = render(100, 20, true);
    expect(html).not.toMatch(/%|width:/);
    expect(html).toBe(render(20, 100, true));
    expect(html).toBe(render(0, 0, true));
  });
});
