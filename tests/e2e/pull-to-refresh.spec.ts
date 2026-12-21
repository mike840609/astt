import { expect, test as base, type Page } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

// The real /api/refresh answer when every quote and rate is still fresh.
const FRESH = {
  data: {
    prices: {
      outcome: "no_due_symbols",
      fetchFailed: false,
      updated: 0,
      changed: 0,
      skippedFresh: 7,
      retryAfterSeconds: 60,
    },
    rates: { updated: 0, changed: 0, skippedFresh: 2, retryAfterSeconds: 2620, fetchFailed: false },
  },
};

// Each test signs in as its own cash-only user: nothing refreshes in the background on
// open, and no other spec changes the totals under it.
const test = base.extend<{ ownUser: void }>({
  ownUser: [
    async ({ page }, use, info) => {
      const fixture = await seedAnalysisFixture(
        `e2e-pull-${info.testId}-${info.repeatEachIndex}@preview.local`,
      );
      await authenticateAnalysisFixture(page.context(), fixture);
      await use();
      await cleanupAnalysisFixture(fixture);
    },
    { auto: true },
  ],
});

test.skip(
  ({ isMobile }) => !isMobile || !hasAnalysisFixtureDatabase(),
  "Mobile-only; seeds a user.",
);

// Browser-level touch input: the gesture listens for touch events on the page.
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  let y = 0;
  const send = (type: "touchStart" | "touchMove" | "touchEnd") =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: 200, y }],
    });
  return {
    async down(at: number) {
      y = at;
      await send("touchStart");
    },
    async moveTo(to: number) {
      const from = y;
      for (let i = 1; i <= 10; i++) {
        y = from + ((to - from) * i) / 10;
        await send("touchMove");
        await page.waitForTimeout(16);
      }
    },
    up: () => send("touchEnd"),
  };
}

const indicator = (page: Page) => page.locator("div:has(> .refresh-ticks)");
const contentOffset = (page: Page) => page.locator("main").evaluate((el) => el.style.transform);
const total = (page: Page) => page.getByTestId("net-worth-card").locator("[title]").first();
const amount = async (page: Page) =>
  Number((await total(page).getAttribute("title"))!.replace(/[^\d.-]/g, ""));

test("leaving History mid-refresh frees the refresh indicator for the next pull", async ({
  page,
}) => {
  await page.goto("/history");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // Hold History's re-render so the tab switch lands while it is in flight.
  await page.route(
    (url) => url.pathname === "/history",
    async (route) => {
      if (route.request().headers()["rsc"]) await new Promise((r) => setTimeout(r, 2000));
      await route.continue().catch(() => {});
    },
  );

  const touch = await finger(page);
  await touch.down(320);
  await touch.moveTo(520);
  await touch.up();
  await expect(indicator(page)).toHaveAttribute("data-refreshing");

  await page
    .getByRole("navigation", { name: "Tab bar" })
    .getByRole("link", { name: "Dashboard" })
    .tap();
  await expect(page).toHaveURL(/\/$/, { timeout: 15000 });
  await expect(indicator(page)).not.toHaveAttribute("data-refreshing", { timeout: 3000 });

  await page.route("**/api/refresh", async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.fulfill({ json: FRESH });
  });
  await expect(total(page)).toBeVisible();
  await touch.down(320);
  await touch.moveTo(520);
  await touch.up();
  await expect(indicator(page)).toHaveAttribute("data-refreshing");
});

test("a dashboard pull shows changes made elsewhere when prices are already fresh", async ({
  page,
}) => {
  await page.route("**/api/refresh", (route) => route.fulfill({ json: FRESH }));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const before = await amount(page);

  const { baseCurrency } = (await (await page.request.get("/api/settings")).json()).data;
  const created = await page.request.post("/api/accounts", {
    data: {
      name: `E2E pull ${Date.now()}`,
      type: "ASSET",
      category: "BANK",
      currency: baseCurrency,
      cashBalance: 1000,
    },
  });
  expect(created.status()).toBe(201);

  const touch = await finger(page);
  await touch.down(320);
  await touch.moveTo(520);
  await touch.up();
  await expect(page.getByText(/Prices are already up to date/)).toBeVisible();
  await expect.poll(() => amount(page), { timeout: 10000 }).toBe(before + 1000);
});

test("a refresh that starts mid-pull does not cancel the pull", async ({ page }) => {
  await page.route("**/api/refresh", (route) => route.fulfill({ json: FRESH }));
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  const touch = await finger(page);
  await touch.down(320);
  await touch.moveTo(420);
  // Same state change a launch/resume background refresh makes.
  await page.evaluate(() => window.dispatchEvent(new Event("prices:refresh")));
  await expect(page.getByText(/Prices are already up to date/)).toBeVisible();

  await touch.moveTo(560);
  expect(await contentOffset(page)).toBe("translateY(52px)");
  await touch.up();
  // The release still asks for a refresh: it lands in the client cooldown.
  await expect(page.getByText(/Please wait \d+s before refreshing/)).toBeVisible();
});

test("pulling again while offline keeps the page instead of reloading it", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => ((window as Window & { kept?: boolean }).kept = true));
  await page.context().setOffline(true);

  const touch = await finger(page);
  await touch.down(320);
  await touch.moveTo(520);
  await touch.up();
  await expect(page.getByText("Failed to refresh prices")).toBeVisible();
  await touch.down(320);
  await touch.moveTo(520);
  await touch.up();
  await expect(page.getByText(/Please wait \d+s before refreshing/)).toBeVisible();
  // A re-read that cannot reach the server falls back to a full page load.
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as Window & { kept?: boolean }).kept)).toBe(true);
});
