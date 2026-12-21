import { expect, test, type Page } from "@playwright/test";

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

test.skip(({ isMobile }) => !isMobile, "Pull to refresh is mobile-only.");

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

test("leaving History mid-refresh stops the refresh indicator", async ({ page }) => {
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
});

test("a dashboard pull shows changes made elsewhere when prices are already fresh", async ({
  page,
  request,
}) => {
  await page.route("**/api/refresh", (route) => route.fulfill({ json: FRESH }));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const before = await amount(page);

  const { baseCurrency } = (await (await request.get("/api/settings")).json()).data;
  const created = await request.post("/api/accounts", {
    data: {
      name: `E2E pull ${Date.now()}`,
      type: "ASSET",
      category: "BANK",
      currency: baseCurrency,
      cashBalance: 1000,
    },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()).data;
  try {
    const touch = await finger(page);
    await touch.down(320);
    await touch.moveTo(520);
    await touch.up();
    await expect(page.getByText(/Prices are already up to date/)).toBeVisible();
    await expect.poll(() => amount(page), { timeout: 10000 }).toBe(before + 1000);
  } finally {
    await request.delete(`/api/accounts/${id}`, { maxRetries: 2 });
  }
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
