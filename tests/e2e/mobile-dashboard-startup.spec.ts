import { expect, test } from "@playwright/test";
import { CLIENT_STORAGE_KEYS } from "@/lib/client-storage";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

test("mobile dashboard loads the visible total first and reveals lower cards once", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "Mobile Chrome" || !hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture("e2e-dashboard-startup@preview.local");
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    // /stocks only redirects to the Plan hub on mobile; nothing on the dashboard
    // should request it (its prefetch was blocked and cost a CSP report).
    const stocksRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/stocks") stocksRequests.push(request.url());
    });
    // A short screen makes the portfolio reliably farther away than the preload margin.
    await page.setViewportSize({ width: 390, height: 600 });
    let requests = 0;
    await page.route("**/api/portfolio-events", (route) => {
      requests++;
      return route.fulfill({
        json: { data: [{ symbol: "MSFT", kind: "dividend", date: "2027-01-02" }] },
      });
    });
    // Record only a boolean, never the user's balance. Checking after the
    // chart settles would miss a count-up from zero on the first frame.
    await page.addInitScript((schemaKey) => {
      localStorage.setItem(schemaKey, "ocean");
      const checkTotal = () => {
        const total = document.querySelector<HTMLElement>('[data-testid="net-worth-card"] [title]');
        if (!total) {
          if (performance.now() < 15000) requestAnimationFrame(checkTotal);
          return;
        }
        performance.mark("first-total", {
          detail: total.firstElementChild?.textContent === total.title,
        });
      };
      requestAnimationFrame(checkTotal);
    }, CLIENT_STORAGE_KEYS.colorSchema.current);
    const response = await page.goto("/");
    const html = await response!.text();
    expect(html).not.toContain('role="gridcell"');
    expect(html).toContain("data-app-launch");
    expect(html).not.toContain('data-testid="desktop-sidebar"');
    await expect(page.locator('head link[rel="apple-touch-startup-image"]').first()).toBeAttached();
    const card = page.getByTestId("net-worth-card");
    await expect(card.locator("[title]").first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("[data-app-launch]")).toHaveCount(0);
    // Restoring a non-green palette must leave the launch mark and header in sync.
    await expect(page.locator("html")).toHaveAttribute("data-color-schema", "ocean");
    const stops = page.locator("#mobile-icon-g stop");
    await expect(stops.first()).toHaveCSS("stop-color", "rgb(52, 211, 153)");
    await expect(stops.last()).toHaveCSS("stop-color", "rgb(6, 95, 70)");
    await expect(page.locator('link[rel="icon"][href^="data:"]')).toHaveCount(0);
    await expect(page.locator("main .recharts-area-curve").first()).toBeAttached();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (performance.getEntriesByName("first-total")[0] as PerformanceMark | undefined)?.detail,
        ),
      )
      .toBe(true);
    const overview = page.getByTestId("portfolio-overview-row");
    await expect(overview).toHaveCount(0);
    expect(requests).toBe(0);
    const main = page.getByRole("main");
    await main.evaluate((el) => {
      el.scrollTop = 400;
    });
    const grid = main.getByRole("grid");
    await expect(grid).toBeInViewport();
    await main.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(overview).toBeVisible();
    await expect(page.getByRole("heading", { name: "Upcoming events" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "All Accounts" })).toBeVisible();
    await expect(main.getByRole("link", { name: "View full watchlist" })).toHaveAttribute(
      "href",
      "/goals",
    );
    expect(stocksRequests).toEqual([]);
    await main.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(card).toBeInViewport();
    await expect(grid).toBeAttached();
    await expect(overview).toBeAttached();
    await overview.scrollIntoViewIfNeeded();
    await expect(overview).toBeInViewport();
    expect(requests).toBe(1);
    await card.scrollIntoViewIfNeeded();
    await page.locator("header").getByRole("button", { name: "Hide values" }).tap();
    await expect(card.locator("[title]")).toHaveCount(0);
    await page.reload();
    await expect(page.locator("header").getByRole("button", { name: "Show values" })).toBeVisible();
    await expect(card).toContainText("***");
    await expect(card.locator("[title]")).toHaveCount(0);
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});

test("the phone mounts desktop navigation on rotation and remembers the collapsed width", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile);
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/accounts");
  const sidebar = page.getByTestId("desktop-sidebar");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(sidebar).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 600 });
  await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toHaveCSS("width", "72px");
  await page.setViewportSize({ width: 390, height: 700 });
  await expect(sidebar).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 600 });
  await expect(sidebar).toHaveCSS("width", "72px");

  // At 14px the md: desktop layout starts at 672 CSS pixels. A fixed 768px
  // mount threshold would leave the user without either navigation control.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 14 } });
  await page.setViewportSize({ width: 700, height: 600 });
  await expect(page.getByRole("navigation", { name: "Tab bar" })).toBeHidden();
  await expect(sidebar).toBeVisible();
  await page.keyboard.press("Control+b");
  await expect(sidebar.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  await page.keyboard.press("Control+Backslash");
  await expect(sidebar).toHaveCSS("width", "72px");
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 650, height: 600 });
  await expect(sidebar).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Tab bar" })).toBeVisible();
});
