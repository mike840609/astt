import { expect, test, type Page } from "@playwright/test";

let accountId: string;
let accountName: string;

test.beforeEach(async ({ request }) => {
  accountName = `E2E manual ${Date.now()}`;
  const response = await request.post("/api/accounts", {
    data: { name: accountName, type: "ASSET", category: "BROKERAGE", currency: "TWD" },
  });
  expect(response.status()).toBe(201);
  accountId = (await response.json()).data.id;
});
test.afterEach(async ({ request }) => {
  await request.delete(`/api/accounts/${accountId}`, { maxRetries: 2 });
});

async function typeHolding(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Enter manually" }).click();
  const symbol = dialog.getByLabel("Symbol");
  // Key by key: the form used to lock after the first character. For one frame after
  // the click above the dialog still takes the focus back, faster than a person types.
  await expect(async () => {
    await symbol.fill("");
    await symbol.pressSequentially("e2ex");
    await expect(symbol).toHaveValue("E2EX", { timeout: 500 });
  }).toPass({ timeout: 5_000 });
  await dialog.getByLabel("Asset Type").selectOption("ETF");
  await dialog.getByLabel("Name").fill("Four letters");
  await dialog.getByLabel("Currency").selectOption("USD");

  // Looking at the search again must not lose what was typed.
  await dialog.getByRole("button", { name: "Search instead" }).click();
  await dialog.getByRole("button", { name: "Enter manually" }).click();
  await expect(symbol).toHaveValue("E2EX");
  await expect(dialog.getByLabel("Name")).toHaveValue("Four letters");
  await dialog.getByLabel("Number of Shares").fill("5");
  return dialog;
}

async function expectHolding(page: Page) {
  await expect(page.getByRole("dialog")).toBeHidden();
  const { data } = await (await page.request.get(`/api/accounts/${accountId}/holdings`)).json();
  expect(data).toEqual([
    expect.objectContaining({
      symbol: "E2EX",
      name: "Four letters",
      assetType: "ETF",
      currency: "USD",
    }),
  ]);
}

test("a holding can be typed in on the account page", async ({ page }) => {
  await page.goto(`/accounts/${accountId}`);
  await page.getByRole("button", { name: "Add Holding" }).filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Enter manually" }).click();
  await expect(dialog.getByLabel("Currency")).toHaveValue("TWD");
  await dialog.getByRole("button", { name: "Search instead" }).click();

  await typeHolding(page);
  await dialog.getByRole("button", { name: "Add Holding" }).click();
  await expectHolding(page);
});

test("a holding can be typed in from the accounts list", async ({ page }) => {
  await page.goto("/accounts");
  await page.getByRole("button", { name: "Add Holding" }).first().click();
  const dialog = await typeHolding(page);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  const picker = dialog.getByRole("combobox");
  if ((await picker.count()) > 0) {
    await picker.click();
    await page.getByRole("option", { name: accountName }).click();
  }
  await dialog.getByRole("button", { name: "Add Holding" }).click();
  await expectHolding(page);
});
