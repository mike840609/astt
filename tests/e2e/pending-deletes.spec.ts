import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/** A delete whose toast still offers Undo has not reached the server yet. */

async function createBrokerage(request: APIRequestContext, cashBalance: number) {
  const res = await request.post("/api/accounts", {
    data: {
      name: `E2E pending delete ${Date.now()}`,
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      cashBalance,
    },
  });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { data: { id: string } }).data.id;
}

const read = async <T>(request: APIRequestContext, path: string) =>
  ((await (await request.get(path)).json()) as { data: T }).data;
const cash = async (request: APIRequestContext, id: string) =>
  Number((await read<{ cashBalance: string }>(request, `/api/accounts/${id}`)).cashBalance);
const quantities = async (request: APIRequestContext, id: string) =>
  (await read<{ quantity: string }[]>(request, `/api/accounts/${id}/holdings`)).map((h) =>
    Number(h.quantity),
  );

/** Keeps the toast (and Undo) open, as a pointer resting on it does. */
async function holdToast(page: Page) {
  await page.locator("[data-sonner-toaster]").dispatchEvent("mousemove");
}

async function addHolding(request: APIRequestContext, id: string) {
  const res = await request.post(`/api/accounts/${id}/holdings`, {
    data: { symbol: "E2EPEND", name: "Again", quantity: 3, assetType: "STOCK", currency: "USD" },
  });
  expect(res.ok()).toBeTruthy();
}

async function deleteHolding(page: Page) {
  const row = page.getByRole("row").filter({ hasText: "Again" });
  await row.hover();
  await row.getByRole("button", { name: "Holding actions for E2EPEND" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  await holdToast(page);
  return row;
}

async function deposit500(request: APIRequestContext, id: string) {
  const res = await request.post(`/api/accounts/${id}/cash-transactions`, {
    data: { type: "DEPOSIT", amount: 500, occurrenceDate: "2026-01-05" },
  });
  expect(res.ok()).toBeTruthy();
}

async function deleteDeposit(page: Page) {
  const actions = page.getByRole("button", { name: /^Transaction actions for Cash, Deposit/ });
  await actions.click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(actions).toHaveCount(0);
  await holdToast(page);
  return actions;
}

async function setBalance(page: Page, from: string, to: string) {
  const main = page.getByRole("main");
  await main.getByRole("button", { name: `Cash Balance ${from}. Edit` }).click();
  await page.getByLabel("New balance").fill(to);
  await page.keyboard.press("Enter");
}

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop-only data mutation flow");
});

test("adding a holding again right after deleting it keeps the new purchase", async ({ page }) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await addHolding(page.request, id);
    await page.goto(`/accounts/${id}`);
    const row = await deleteHolding(page);

    await page
      .getByRole("button", { name: "Add Holding" })
      .filter({ visible: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Enter manually" }).click();
    // The name first: the manual fields fold up once there is a symbol.
    await dialog.getByLabel("Name", { exact: true }).fill("Again");
    await dialog.getByLabel("Symbol").fill("E2EPEND");
    await dialog.getByLabel("Number of Shares").fill("7");
    await dialog.getByRole("button", { name: "Add Holding" }).click();
    await expect(dialog).not.toBeVisible();
    await expect(row).toBeVisible();
    // The delete is done, so Undo is no longer offered.
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);

    await page.goto("about:blank");
    await page.waitForTimeout(1_000);
    expect(await quantities(page.request, id)).toEqual([7]);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a balance entered right after deleting a deposit is the final balance", async ({ page }) => {
  const id = await createBrokerage(page.request, 500);
  try {
    await deposit500(page.request, id);
    await page.goto(`/accounts/${id}`);
    await deleteDeposit(page);
    await setBalance(page, "$1,000", "700");
    await expect(
      page.getByRole("main").getByRole("button", { name: "Cash Balance $700. Edit" }),
    ).toBeVisible();

    await page.goto("about:blank");
    await page.waitForTimeout(1_000);
    expect(await cash(page.request, id)).toBe(700);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a balance is not saved on top of a delete that failed", async ({ page }) => {
  const id = await createBrokerage(page.request, 500);
  try {
    await deposit500(page.request, id);
    await page.route(`**/api/accounts/${id}/transactions/*`, (route) =>
      route.request().method() === "DELETE"
        ? route.fulfill({ status: 500, body: "" })
        : route.fallback(),
    );
    await page.goto(`/accounts/${id}`);
    const row = await deleteDeposit(page);
    await setBalance(page, "$1,000", "700");

    await expect(page.getByText("Failed to delete transaction")).toBeVisible();
    await expect(page.getByText(/Not saved/)).toBeVisible();
    await expect(row).toBeVisible();
    // The entered amount is still there to save again.
    await expect(page.getByLabel("New balance")).toHaveValue("700");
    expect(await cash(page.request, id)).toBe(1000);

    await page.getByLabel("New balance").press("Enter");
    await expect.poll(() => cash(page.request, id)).toBe(700);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a pending transaction delete survives moving to another page and closing the app", async ({
  page,
}) => {
  const id = await createBrokerage(page.request, 500);
  try {
    await deposit500(page.request, id);
    await page.goto(`/accounts/${id}`);
    await deleteDeposit(page);
    await page.getByRole("main").getByRole("link", { name: "Accounts", exact: true }).click();
    await expect(page).toHaveURL(/\/accounts$/);
    await page.goto("about:blank");
    await expect.poll(() => cash(page.request, id), { timeout: 10_000 }).toBe(500);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

for (const from of ["settings", "profile menu"]) {
  test(`signing out from the ${from} still carries out a pending delete`, async ({
    page,
    browser,
  }) => {
    const id = await createBrokerage(page.request, 500);
    // Signing out drops this page's session, so check and clean up with a copy of it.
    const other = await browser.newContext({ storageState: await page.context().storageState() });
    try {
      await deposit500(page.request, id);
      await page.goto(`/accounts/${id}`);
      await deleteDeposit(page);
      if (from === "settings") {
        await page.getByRole("button", { name: "Profile menu" }).filter({ visible: true }).click();
        await page.getByRole("menuitem", { name: "Settings" }).click();
        await expect(page).toHaveURL(/\/settings$/);
        await page.getByRole("main").getByRole("button", { name: "Sign Out" }).click();
      } else {
        await page.getByRole("button", { name: "Profile menu" }).filter({ visible: true }).click();
        await page.getByRole("menuitem", { name: "Sign Out" }).click();
      }
      await expect(page).toHaveURL(/\/login/);
      await expect.poll(() => cash(other.request, id), { timeout: 5_000 }).toBe(500);
    } finally {
      await other.request.delete(`/api/accounts/${id}`);
      await other.close();
    }
  });
}
