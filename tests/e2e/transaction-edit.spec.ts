import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { openRowMenu } from "./row-menu";

async function createBrokerage(request: APIRequestContext, cashBalance: number) {
  const res = await request.post("/api/accounts", {
    data: {
      name: `E2E tx edit ${Date.now()}`,
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      cashBalance,
    },
  });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { data: { id: string } }).data.id;
}

type Tx = {
  isCash: boolean;
  type: string;
  quantity: string;
  unitPrice: number | null;
  note: string | null;
};
const ledger = async (request: APIRequestContext, id: string) =>
  (
    (await (await request.get(`/api/accounts/${id}/transactions`)).json()) as {
      data: { transactions: Tx[] };
    }
  ).data.transactions;
const cash = async (request: APIRequestContext, id: string) =>
  Number(
    ((await (await request.get(`/api/accounts/${id}`)).json()) as { data: { cashBalance: string } })
      .data.cashBalance,
  );

const history = (page: Page) =>
  page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByText("Transaction History", { exact: true }) });

async function openEdit(page: Page, name: RegExp) {
  await openRowMenu(history(page).getByRole("button", { name }).first());
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  return page.getByRole("dialog", { name: "Edit Transaction" });
}

test("a negative adjustment can be edited", async ({ page, isMobile }) => {
  const id = await createBrokerage(page.request, 0);
  try {
    await page.request.patch(`/api/accounts/${id}`, { data: { cashBalance: -500, note: "fix" } });
    await page.goto(`/accounts/${id}`);
    const dialog = await openEdit(page, /^Transaction actions for Cash, Adjustment/);
    const quantity = dialog.getByLabel("Quantity");
    await expect(quantity).toHaveValue("-500");
    await quantity.fill("-650.25");
    await expect(quantity).toHaveValue("-650.25");

    const sign = dialog.getByRole("button", { name: "Negative amount" });
    await (isMobile ? sign.tap() : sign.click());
    await expect(quantity).toHaveValue("650.25");
    await (isMobile ? sign.tap() : sign.click());
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect.poll(() => cash(page.request, id)).toBe(-650.25);

    // A withdrawal is a positive amount: the sign does not survive the switch.
    const again = await openEdit(page, /^Transaction actions for Cash, Adjustment/);
    await again.getByLabel("Type").click();
    await page.getByRole("option", { name: "Withdrawal" }).click();
    await expect(quantity).toHaveValue("650.25");
    await expect(sign).toHaveCount(0);
    await quantity.fill("7");
    await quantity.press("Home");
    await page.keyboard.type("-");
    await expect(quantity).toHaveValue("7");
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a buy price can be added, changed and cleared later", async ({ page }) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await page.request.post(`/api/accounts/${id}/holdings`, {
      data: { symbol: "E2EPX", name: "Priced", quantity: 4, assetType: "STOCK", currency: "USD" },
    });
    await page.goto(`/accounts/${id}`);
    const buy = async () => (await ledger(page.request, id)).find((tx) => !tx.isCash);

    let dialog = await openEdit(page, /^Transaction actions for E2EPX/);
    await expect(dialog.getByLabel("Unit price")).toHaveValue("");
    await dialog.getByLabel("Unit price").fill("12.5");
    // This buy never moved cash, so nothing about the balance is announced.
    await expect(dialog.getByText(/cash balance/i)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(history(page).getByText("@ $12.50")).toBeVisible();
    expect(await buy()).toMatchObject({ unitPrice: 12.5 });
    expect(await cash(page.request, id)).toBe(1000);

    dialog = await openEdit(page, /^Transaction actions for E2EPX/);
    await expect(dialog.getByLabel("Unit price")).toHaveValue("12.5");
    await dialog.getByLabel("Unit price").fill("0");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByLabel("Unit price")).toHaveAttribute("aria-invalid", "true");
    await dialog.getByLabel("Unit price").fill("");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(history(page).getByText("@ $")).toHaveCount(0);
    expect(await buy()).toMatchObject({ unitPrice: null });
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("correcting the price of a buy that used cash corrects the cash", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Same form on phones");
  const id = await createBrokerage(page.request, 1000);
  try {
    await page.request.post(`/api/accounts/${id}/recurring-investments`, {
      data: {
        symbol: "AAPL",
        name: "Apple",
        assetType: "STOCK",
        holdingCurrency: "USD",
        amount: 400,
        frequency: "WEEKLY",
        startDate: new Date().toISOString().slice(0, 10),
      },
    });
    await expect.poll(() => cash(page.request, id)).toBe(600);
    await page.goto(`/accounts/${id}`);
    const dialog = await openEdit(page, /^Transaction actions for AAPL/);
    const price = dialog.getByLabel("Unit price");
    const { unitPrice } = (await ledger(page.request, id)).find((tx) => !tx.isCash)!;
    await expect(price).toHaveValue(String(unitPrice));
    // The server refuses another type for a row that moved cash.
    await expect(dialog.getByLabel("Type")).toBeDisabled();
    await expect(dialog.getByText(/type can't be changed/)).toBeVisible();

    await price.fill("");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(price).toHaveAttribute("aria-invalid", "true");
    expect(await cash(page.request, id)).toBe(600);

    // 5% more for the same shares: 400 becomes 420.
    await price.fill((unitPrice! * 1.05).toFixed(6));
    await expect(dialog.getByText(/cash balance/i)).toBeVisible();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect.poll(() => cash(page.request, id)).toBeCloseTo(580, 3);
    await expect(
      page.getByRole("main").getByRole("button", { name: "Cash Balance $580. Edit" }),
    ).toBeVisible();
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

async function addPricedBuy(request: APIRequestContext, id: string) {
  const res = await request.post(`/api/accounts/${id}/holdings`, {
    data: {
      symbol: "E2EHID",
      name: "Hidden",
      quantity: 4,
      unitPrice: 12.5,
      assetType: "STOCK",
      currency: "USD",
    },
  });
  expect(res.ok()).toBeTruthy();
}

test("privacy mode hides the amounts in the form and keeps the ones nobody typed", async ({
  page,
}) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await addPricedBuy(page.request, id);
    await page.addInitScript(() => localStorage.setItem("asset-tracker:v1:privacy-mode", "true"));
    await page.goto(`/accounts/${id}`);
    const buy = async () => (await ledger(page.request, id)).find((tx) => !tx.isCash)!;

    let dialog = await openEdit(page, /^Transaction actions for E2EHID/);
    for (const field of ["Quantity", "Unit price"]) {
      await expect(dialog.getByLabel(field)).toHaveValue("");
      await expect(dialog.getByLabel(field)).toHaveAttribute("placeholder", /hidden/i);
    }
    await dialog.getByLabel("Note").fill("checked");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(await buy()).toMatchObject({ unitPrice: 12.5, note: "checked" });
    expect(Number((await buy()).quantity)).toBe(4);

    // Typed and removed again is still "keep it": the form cannot show what it would clear.
    dialog = await openEdit(page, /^Transaction actions for E2EHID/);
    await dialog.getByLabel("Unit price").fill("9");
    await dialog.getByLabel("Unit price").fill("");
    await dialog.getByLabel("Quantity").fill("6");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(await buy()).toMatchObject({ unitPrice: 12.5 });
    expect(Number((await buy()).quantity)).toBe(6);

    dialog = await openEdit(page, /^Transaction actions for E2EHID/);
    await dialog.getByLabel("Unit price").fill("20");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(await buy()).toMatchObject({ unitPrice: 20 });
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("in privacy mode a new type keeps the hidden amount", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Same form on phones");
  const id = await createBrokerage(page.request, 1000);
  try {
    await page.request.patch(`/api/accounts/${id}`, { data: { cashBalance: 700, note: "fix" } });
    await page.addInitScript(() => localStorage.setItem("asset-tracker:v1:privacy-mode", "true"));
    await page.goto(`/accounts/${id}`);
    const dialog = await openEdit(page, /^Transaction actions for Cash, Adjustment/);
    await dialog.getByLabel("Type").click();
    await page.getByRole("option", { name: "Withdrawal" }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    const row = (await ledger(page.request, id)).find((tx) => tx.note === "fix");
    expect(row).toMatchObject({ type: "WITHDRAWAL" });
    expect(await cash(page.request, id)).toBe(700);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("hiding values closes an open edit form", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Uses the desktop shortcut");
  const id = await createBrokerage(page.request, 1000);
  try {
    await addPricedBuy(page.request, id);
    await page.goto(`/accounts/${id}`);
    const dialog = await openEdit(page, /^Transaction actions for E2EHID/);
    await expect(dialog.getByLabel("Unit price")).toHaveValue("12.5");
    await dialog.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Control+;");
    await expect(dialog).not.toBeVisible();
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("turning a priced buy into an adjustment says that the price goes", async ({ page }) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await addPricedBuy(page.request, id);
    await page.goto(`/accounts/${id}`);
    await expect(history(page).getByText("@ $12.50")).toBeVisible();
    const dialog = await openEdit(page, /^Transaction actions for E2EHID/);
    await dialog.getByLabel("Type").click();
    await page.getByRole("option", { name: "Adjustment" }).click();
    await expect(dialog.getByText(/no unit price/i)).toBeVisible();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(history(page).getByText("@ $")).toHaveCount(0);
    expect((await ledger(page.request, id))[0]).toMatchObject({ type: "EDIT", unitPrice: null });
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});
