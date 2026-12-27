import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop only");
  const url = testInfo.project.use.baseURL ?? "http://127.0.0.1:3000";
  await context.addCookies([{ name: "NEXT_LOCALE", value: "zh-TW", url }]);
});

test("pages carry the same name in the navigation and in their heading", async ({ page }) => {
  for (const [route, name] of [
    ["/history", "歷史紀錄"],
    ["/projections", "財務預測"],
  ] as const) {
    await page.goto(route);
    await expect(page).toHaveTitle(`${name} · astt`);
    await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  }
});

test("currency names in the settings follow the app language", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: /^基礎貨幣/ }).click();
  const search = page.getByPlaceholder("搜尋貨幣...");
  await search.fill("日圓");
  await expect(page.getByRole("option", { name: /JPY/ })).toContainText("日圓");
  // English names and codes still find it.
  await search.fill("yen");
  await expect(page.getByRole("option", { name: /JPY/ })).toBeVisible();
});

test("an option holding and a category goal have no English labels", async ({ page }) => {
  const created = await page.request.post("/api/accounts", {
    data: {
      name: `E2E zh-TW ${Date.now()}`,
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      cashBalance: 0,
    },
  });
  expect(created.ok()).toBeTruthy();
  const { data: account } = (await created.json()) as { data: { id: string } };
  const goalRes = await page.request.post("/api/goals", {
    data: {
      name: `E2E zh-TW goal ${Date.now()}`,
      targetAmount: 1000,
      targetCurrency: "USD",
      scope: "CATEGORY",
      scopeRefId: "BROKERAGE",
    },
  });
  expect(goalRes.ok()).toBeTruthy();
  const { data: goal } = (await goalRes.json()) as { data: { id: string; name: string } };

  try {
    const option = await page.request.post(`/api/accounts/${account.id}/holdings`, {
      data: {
        symbol: "AAPL290119C00150000",
        assetType: "OPTION",
        name: "AAPL option",
        quantity: 2,
      },
    });
    expect(option.ok()).toBeTruthy();
    await page.goto(`/accounts/${account.id}`);
    await expect(page.getByText(/AAPL 2029年1月19日/).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(/Jan 19|contracts|\/share/)).toHaveCount(0);

    await page.goto("/");
    const largest = page.getByTestId("portfolio-concentration-row").filter({ visible: true });
    await largest.scrollIntoViewIfNeeded();
    await expect(largest.getByText(/AAPL 2029年1月19日/)).toBeVisible();
    await expect(largest.getByText(/Jan 19/)).toHaveCount(0);

    await page.goto("/accounts");
    const tiles = page.locator("svg text").filter({ hasText: "E2E zh-TW" }).first();
    await tiles.scrollIntoViewIfNeeded();
    // The label lets clicks through to the tile below it.
    const box = (await tiles.boundingBox())!;
    await page.mouse.click(box.x + 4, box.y + 4);
    await expect(page.getByText(/AAPL 2029年1月19日/).last()).toBeAttached();
    await expect(page.locator('[role="img"] .sr-only').getByText(/AAPL 2029年/)).toBeAttached();
    await expect(page.getByText(/Jan 19/)).toHaveCount(0);

    await page.goto("/goals");
    const card = page.locator(`#goal-${goal.id}`);
    await expect(card).toContainText("券商");
    await expect(card).not.toContainText(/brokerage/i);
  } finally {
    await page.request.delete(`/api/goals/${goal.id}`);
    await page.request.delete(`/api/accounts/${account.id}`);
  }
});
