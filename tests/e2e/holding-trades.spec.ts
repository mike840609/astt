import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

let accountId: string;

async function createAccount(request: APIRequestContext) {
  const response = await request.post("/api/accounts", {
    data: {
      name: `E2E trades ${Date.now()}`,
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      cashBalance: 1000,
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).data.id as string;
}
async function account(request: APIRequestContext) {
  const { data } = await (await request.get(`/api/accounts/${accountId}`)).json();
  return {
    cash: Number(data.cashBalance),
    holdings: (data.holdings as { symbol: string; quantity: string }[]).map((h) => [
      h.symbol,
      Number(h.quantity),
    ]),
  };
}
/** A click before the page is interactive does nothing, so click until the menu is open. */
async function openRowMenu(page: Page, name: string | RegExp) {
  const menu = page.getByRole("menu");
  await expect(async () => {
    if (!(await menu.isVisible())) {
      await page.getByRole("button", { name }).filter({ visible: true }).click({ timeout: 2_000 });
    }
    await expect(menu).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}
const openMenu = (page: Page, symbol: string) => openRowMenu(page, `Holding actions for ${symbol}`);

test.beforeEach(async ({ request }) => {
  accountId = await createAccount(request);
});
test.afterEach(async ({ request }) => {
  await request.delete(`/api/accounts/${accountId}`, { maxRetries: 2 });
});

test("a purchase can be paid from cash, with a warning before it overdraws", async ({
  page,
  request,
}) => {
  await page.goto(`/accounts/${accountId}`);
  await page.getByRole("button", { name: "Add Holding" }).filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Enter manually" }).click();
  await dialog.getByLabel("Name").fill("E2E Corp");
  await dialog.getByLabel("Symbol").fill("E2ET");
  await dialog.getByLabel("Number of Shares").fill("6");

  const fromCash = dialog.getByLabel("Pay from the account's cash");
  await expect(fromCash).not.toBeChecked();
  await fromCash.check();
  await expect(dialog.getByRole("button", { name: "Add Holding" })).toBeDisabled();

  const price = dialog.getByLabel("Buy unit price");
  await price.fill("200");
  await expect(dialog.getByText("$1,200 will be taken out, leaving -$200.")).toBeVisible();
  await dialog.getByRole("button", { name: "Add Holding" }).click();
  await expect(dialog.getByRole("alert")).toContainText("-$200");
  await expect(dialog.getByRole("button", { name: "Buy anyway" })).toBeVisible();
  expect(await account(request)).toEqual({ cash: 1000, holdings: [] });

  // A different amount is a new decision.
  await price.fill("150");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add Holding" }).click();
  await expect(dialog).toBeHidden();
  expect(await account(request)).toEqual({ cash: 100, holdings: [["E2ET", 6]] });
});

test("a holding can be sold into cash and keeps its history", async ({ page, request }) => {
  await request.post(`/api/accounts/${accountId}/holdings`, {
    data: { symbol: "E2ET", name: "E2E Corp", assetType: "STOCK", currency: "USD", quantity: 6 },
  });
  await page.goto(`/accounts/${accountId}`);
  await openMenu(page, "E2ET");
  await page.getByRole("menuitem", { name: "Sell" }).click();
  const dialog = page.getByRole("dialog", { name: "Sell E2ET" });

  await dialog.getByLabel("Quantity to sell").fill("7");
  await dialog.getByLabel("Price per share").fill("50");
  await dialog.getByRole("button", { name: "Sell" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("You can sell at most 6.");

  await dialog.getByRole("button", { name: "All" }).click();
  await expect(dialog.getByLabel("Quantity to sell")).toHaveValue("6");
  await expect(dialog.getByLabel("Add the money to the account's cash")).toBeChecked();
  await expect(dialog.getByText("You receive $300.")).toBeVisible();
  await dialog.getByRole("button", { name: "Sell" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("button", { name: "Holding actions for E2ET" })).toHaveCount(0);
  await expect(page.getByText("SELL").filter({ visible: true }).first()).toBeVisible();
  expect(await account(request)).toEqual({ cash: 1300, holdings: [] });
});

test("a quantity change can be marked as a split", async ({ page, request }) => {
  await request.post(`/api/accounts/${accountId}/holdings`, {
    data: { symbol: "E2ET", name: "E2E Corp", assetType: "STOCK", currency: "USD", quantity: 6 },
  });
  await page.goto(`/accounts/${accountId}`);
  await openMenu(page, "E2ET");
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  const split = dialog.getByLabel("This is a stock split or stock dividend");
  await expect(split).toHaveCount(0);
  await dialog.getByLabel("Number of Shares").fill("12");
  await split.check();
  const saved = page.waitForRequest((r) => r.method() === "PATCH");
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  expect((await saved).postDataJSON()).toMatchObject({ quantity: 12, isSplit: true });
  await expect(dialog).toBeHidden();
  expect(await account(request)).toEqual({ cash: 1000, holdings: [["E2ET", 12]] });

  // No cash moved, but as a buy the split would claim that the shares were free.
  await openRowMenu(page, /^Transaction actions for E2ET, Adjustment/);
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const row = page.getByRole("dialog", { name: "Edit Transaction" });
  await expect(row.getByLabel("Type")).toBeDisabled();
  await expect(row.getByText(/stock split.*type can't be changed/)).toBeVisible();
});

test("the price of a purchase and a sale paid with cash can be corrected", async ({
  page,
  request,
}) => {
  const stock = { symbol: "E2ET", name: "E2E Corp", assetType: "STOCK", currency: "USD" };
  const bought = await request.post(`/api/accounts/${accountId}/holdings`, {
    data: { ...stock, quantity: 6, unitPrice: 100, payFromCash: true },
  });
  expect(bought.status()).toBe(201);
  const { id } = (await bought.json()).data;
  const sold = await request.post(`/api/accounts/${accountId}/holdings/sell`, {
    data: { id, quantity: 2, unitPrice: 150 },
  });
  expect(sold.status()).toBe(200);
  expect((await account(request)).cash).toBe(700);

  await page.goto(`/accounts/${accountId}`);
  for (const [type, price, cash] of [
    ["Buy", "110", 640],
    ["Sell", "160", 660],
  ] as const) {
    await openRowMenu(page, new RegExp(`^Transaction actions for E2ET, ${type}`));
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit Transaction" });
    await dialog.getByLabel("Unit price").fill(price);
    await expect(
      dialog.getByText("Saving also changes this account's cash balance."),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(await account(request)).toEqual({ cash, holdings: [["E2ET", 4]] });
  }
});
