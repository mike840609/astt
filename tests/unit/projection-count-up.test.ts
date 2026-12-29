import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../messages/en-US.json";
import { ProjectionView } from "@/components/projections/projection-view";

vi.mock("@/hooks/use-is-mobile", () => ({ useIsViewportReady: () => true }));
vi.mock("@/components/projections/lazy-projection-chart", () => ({
  LazyProjectionChart: () => null,
}));

let privateView = false;
vi.mock("@/components/layout/privacy-mode-context", () => ({
  usePrivacyMode: () => ({ privacyMode: privateView }),
}));

// In Node we can exercise React updates synchronously, without relying on
// animation-frame timing or the browser's motion preference.
let frames = 0;
vi.mock("@/hooks/use-count-up", () => ({
  useCountUp(end: number) {
    const [frame, next] = useState(0);
    if (frame < frames) next(frame + 1);
    return frame === frames ? end : 0;
  },
}));

function render(frameCount: number, privacyMode: boolean) {
  frames = frameCount;
  privateView = privacyMode;
  let reads = 0;
  const view = createElement(ProjectionView, {
    userId: "one",
    baseCurrency: "USD",
    projectionData: {
      get latestNetWorth() {
        reads++;
        return 1000;
      },
      trailing12mSavings: 0,
      hasAccounts: true,
      hasData: true,
      annualSnapshots: [],
    },
  });
  const provider = { locale: "en-US", timeZone: "UTC", messages, children: view };
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, provider));
  return { html, reads };
}

describe("projected portfolio", () => {
  it("updates the headline without rereading calculator inputs on each frame", () => {
    const still = render(0, false);
    const animated = render(5, false);
    expect(animated.html).toContain("$7,612");
    expect(animated.reads).toBe(still.reads);
  });

  it("keeps the projected amount masked", () => {
    expect(render(5, true).html).not.toContain("$7,612");
  });
});
