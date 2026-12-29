import { createElement, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DayChange } from "@/components/accounts/holding-performance";
import { WatchlistCard } from "@/components/dashboard/watchlist-card";
import { StockTrackerView } from "@/components/stocks/stock-tracker-view";
import type { SerializedTrackedStock } from "@/lib/services/stock-watch-service";
import messages from "../../messages/en-US.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
const settings = vi.hoisted(() => ({ ready: true, private: false, mobile: false }));
vi.mock("@/hooks/use-is-mobile", () => ({
  useIsViewportReady: () => settings.ready,
  useIsMobile: () => settings.mobile,
}));
vi.mock("@/components/layout/privacy-mode-context", () => ({
  usePrivacyMode: () => ({ privacyMode: settings.private }),
}));

const recorded = "2026-06-01T00:00:00Z";
const stock: SerializedTrackedStock = {
  id: "a",
  symbol: "A",
  userId: "one",
  name: "Alpha",
  exchange: "NASDAQ",
  currency: "USD",
  recordDate: "2026-06-01",
  recordPrice: 100,
  latestPrice: 105,
  latestPriceCurrency: "USD",
  latestPriceUpdatedAt: recorded,
  change: 5,
  changePercent: 5,
  note: null,
  sortOrder: 0,
  createdAt: recorded,
  updatedAt: recorded,
};

function render(stocks: SerializedTrackedStock[], locale = "en-US") {
  return renderMarketRows(createElement(StockTrackerView, { stocks }), locale);
}

function renderMarketRows(children: ReactNode, locale = "en-US") {
  const provider = {
    locale,
    messages,
    timeZone: "America/Los_Angeles",
    children,
  };
  return renderToStaticMarkup(createElement(NextIntlClientProvider, provider));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  settings.ready = true;
  settings.private = settings.mobile = false;
});

describe("watchlist rows", () => {
  it("reuses date and percentage formatters across the list", () => {
    let dates = 0;
    let percents = 0;
    vi.stubGlobal(
      "Intl",
      Object.assign(Object.create(Intl), {
        DateTimeFormat: new Proxy(Intl.DateTimeFormat, {
          construct(target, args) {
            if (args[1]?.dateStyle === "medium") dates++;
            return Reflect.construct(target, args);
          },
        }),
        NumberFormat: new Proxy(Intl.NumberFormat, {
          construct(target, args) {
            if (args[1]?.style === "percent") percents++;
            return Reflect.construct(target, args);
          },
        }),
      }),
    );
    const html = render(Array.from({ length: 10 }, (_, i) => ({ ...stock, id: String(i) })));
    expect(html.match(/Jun 1, 2026/g)).toHaveLength(10);
    expect(html.match(/5\.00%/g)).toHaveLength(10);
    expect({ dates, percents }).toEqual({ dates: 1, percents: 1 });
  });

  it("formats the dashboard preview and the signed holding changes once per style", () => {
    let percents = 0;
    vi.stubGlobal(
      "Intl",
      Object.assign(Object.create(Intl), {
        NumberFormat: new Proxy(Intl.NumberFormat, {
          construct(target, args) {
            if (args[1]?.style === "percent") percents++;
            return Reflect.construct(target, args);
          },
        }),
      }),
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 5, 3, 1));
    const stocks = Array.from({ length: 3 }, (_, i) => ({ ...stock, id: String(i) }));
    const children = createElement(
      Fragment,
      null,
      createElement(WatchlistCard, { stocks }),
      ...[0.05, -0.05, 0].map((dayChange) => createElement(DayChange, { holding: { dayChange } })),
    );
    const html = renderMarketRows(children);
    expect(html).toContain("+5.00%");
    expect(html).toContain("-5.00%");
    expect(html).toContain("0.00%");
    expect(percents).toBe(2);
    expect(html.match(/title="Tracked for 2 days"/g)).toHaveLength(3);
  });

  it("shows local tracking durations as soon as the viewport is ready", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 5, 3, 1));
    settings.ready = false;
    expect(render([stock])).not.toContain("Tracked for");
    settings.ready = true;
    expect(render([stock])).toContain("Tracked for 2 days");
  });

  it("keeps calendar dates localized and masks prices and percentages on mobile", () => {
    settings.mobile = true;
    settings.private = true;
    const html = render([stock], "zh-TW");
    expect(html).toContain("2026年6月1日");
    expect(html).toContain("***");
    expect(html).not.toContain("$105");
    expect(html).not.toContain("5.00%");
  });

  it("distinguishes missing quotes from zero changes", () => {
    const html = render([
      {
        ...stock,
        latestPriceUpdatedAt: null,
        latestPrice: null,
        change: null,
        changePercent: null,
      },
    ]);
    expect(html).toContain("No latest price");
    expect(html).toContain("Unavailable");
    expect(html).not.toContain("0.00%");
  });
});
