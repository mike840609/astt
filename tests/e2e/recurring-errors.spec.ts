import { expect, test, type Page, type Route } from "@playwright/test";

const LISTS = [
  { path: "recurring-investments", empty: "No recurring investments yet." },
  { path: "recurring-cash-transactions", empty: "No recurring transactions yet." },
] as const;
const listUrl = (path: string) => `**/api/accounts/*/${path}`;

async function createAccount(page: Page) {
  const created = await page.request.post("/api/accounts", {
    data: {
      name: `E2E recurring errors ${Date.now()}`,
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      cashBalance: 0,
    },
  });
  expect(created.ok()).toBeTruthy();
  return ((await created.json()) as { data: { id: string } }).data.id;
}

// "No rules yet" after a failed request invites a duplicate rule.
test("a failed load of recurring rules shows an error with a retry, not an empty list", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop-only data mutation flow");

  const accountId = await createAccount(page);
  try {
    // One refused by the server, one cut off by the network.
    await page.route(listUrl(LISTS[0].path), (route) =>
      route.fulfill({ status: 500, json: { error: { message: "Internal server error" } } }),
    );
    await page.route(listUrl(LISTS[1].path), (route) => route.abort());
    await page.goto(`/accounts/${accountId}`);

    for (const [index, name] of ["Investments", "Cash"].entries()) {
      const section = page.getByRole("region", { name, exact: true });
      const alert = section.getByRole("alert");
      await expect(alert).toBeVisible();
      await expect(section.getByText(LISTS[index].empty)).toHaveCount(0);

      await page.unroute(listUrl(LISTS[index].path));
      await alert.getByRole("button", { name: "Try again" }).click();
      await expect(section.getByText(LISTS[index].empty)).toBeVisible();
      await expect(alert).toHaveCount(0);
    }
  } finally {
    await page.request.delete(`/api/accounts/${accountId}`);
  }
});

test("a failed refresh keeps the recurring rules that were already loaded", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop-only data mutation flow");

  const accountId = await createAccount(page);
  try {
    const rule = await page.request.post(`/api/accounts/${accountId}/recurring-cash-transactions`, {
      data: { type: "DEPOSIT", amount: 1234, frequency: "MONTHLY", startDate: "2099-01-01" },
    });
    expect(rule.ok()).toBeTruthy();
    await page.goto(`/accounts/${accountId}`);
    const section = page.getByRole("region", { name: "Cash", exact: true });
    await expect(section.getByText("+$1,234")).toBeVisible();

    // Pausing succeeds; only the list request that follows it fails.
    const failList = (route: Route) => route.abort();
    await page.route(listUrl(LISTS[1].path), failList);
    await section.getByRole("button", { name: /Monthly/ }).click();
    await page.getByRole("menuitem", { name: "Pause" }).click();

    await expect(section.getByRole("alert")).toBeVisible();
    await expect(section.getByText("+$1,234")).toBeVisible();

    await page.unroute(listUrl(LISTS[1].path), failList);
    await section.getByRole("alert").getByRole("button", { name: "Try again" }).click();
    await expect(section.getByText("Paused")).toBeVisible();
    await expect(section.getByRole("alert")).toHaveCount(0);
  } finally {
    await page.request.delete(`/api/accounts/${accountId}`);
  }
});
