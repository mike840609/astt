import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import pg from "pg";
import { openRowMenu } from "./row-menu";

loadEnvConfig(process.cwd());

async function createBrokerage(request: APIRequestContext, cashBalance: number) {
  const res = await request.post("/api/accounts", {
    data: {
      name: `E2E stale state ${Date.now()}`,
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      cashBalance,
    },
  });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { data: { id: string } }).data.id;
}

async function addHolding(request: APIRequestContext, accountId: string) {
  const res = await request.post(`/api/accounts/${accountId}/holdings`, {
    data: { symbol: "E2EDEL", name: "Delete me", quantity: 3, assetType: "STOCK", currency: "USD" },
  });
  expect(res.ok()).toBeTruthy();
}

const holdings = async (request: APIRequestContext, accountId: string) =>
  ((await (await request.get(`/api/accounts/${accountId}/holdings`)).json()) as { data: unknown[] })
    .data.length;

async function deleteHolding(page: Page) {
  const row = page.getByRole("row").filter({ hasText: "Delete me" });
  await row.hover();
  await openRowMenu(row.getByRole("button", { name: "Holding actions for E2EDEL" }));
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  return row;
}

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop-only data mutation flow");
});

test("a holding the server could not delete comes back with a message", async ({ page }) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await addHolding(page.request, id);
    await page.route(`**/api/accounts/${id}/holdings`, (route) =>
      route.request().method() === "DELETE"
        ? route.fulfill({ status: 500, body: "" })
        : route.fallback(),
    );
    await page.goto(`/accounts/${id}`);
    const row = await deleteHolding(page);

    // The delete is sent when the 12-second toast closes.
    await expect(page.getByText("Failed to delete holding")).toBeVisible({ timeout: 18_000 });
    await expect(row).toBeVisible();
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a pending holding delete survives moving to another page and closing the app", async ({
  page,
}) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await addHolding(page.request, id);
    await page.goto(`/accounts/${id}`);
    await deleteHolding(page);
    await page.getByRole("main").getByRole("link", { name: "Accounts", exact: true }).click();
    await expect(page).toHaveURL(/\/accounts$/);
    // Unloads the document while the toast still offers Undo.
    await page.goto("about:blank");

    await expect.poll(() => holdings(page.request, id), { timeout: 10_000 }).toBe(0);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

async function addDepositRule(page: Page) {
  await page
    .getByRole("region", { name: "Cash", exact: true })
    .getByRole("button", { name: "Add" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("15000");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
}

test("a rule that posts at once updates the balance at the top", async ({ page }) => {
  const id = await createBrokerage(page.request, 99_500);
  try {
    await page.goto(`/accounts/${id}`);
    const main = page.getByRole("main");
    await expect(main.getByRole("button", { name: "Cash Balance $99,500. Edit" })).toBeVisible();
    await addDepositRule(page);
    await expect(main.getByRole("button", { name: "Cash Balance $114,500. Edit" })).toBeVisible({
      timeout: 10_000,
    });
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a rule that posts late still updates the balance", async ({ page }) => {
  test.skip(!process.env.DATABASE_URL, "Needs the database to delay the posting");
  const id = await createBrokerage(page.request, 99_500);
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await page.goto(`/accounts/${id}`);
    // Holds the balance update back; the rule itself can still be created.
    await db.query("BEGIN");
    await db.query('SELECT 1 FROM "Account" WHERE id = $1 FOR NO KEY UPDATE', [id]);
    await addDepositRule(page);
    await page.waitForTimeout(1_500);
    await db.query("ROLLBACK");

    const main = page.getByRole("main");
    await expect(main.getByRole("button", { name: "Cash Balance $114,500. Edit" })).toBeVisible({
      timeout: 10_000,
    });
  } finally {
    await db.end();
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a late post shows although another rule of the account cannot post", async ({ page }) => {
  test.skip(!process.env.DATABASE_URL, "Needs the database to delay the posting");
  const id = await createBrokerage(page.request, 99_500);
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    // A buy whose price is in another currency than the holding stays due.
    const holding = await page.request.post(`/api/accounts/${id}/holdings`, {
      data: { symbol: "E2ESTUCK", name: "Stuck", quantity: 1, assetType: "STOCK", currency: "EUR" },
    });
    expect(holding.ok()).toBeTruthy();
    const stuck = await page.request.post(`/api/accounts/${id}/recurring-investments`, {
      data: {
        symbol: "E2ESTUCK",
        name: "Stuck",
        assetType: "STOCK",
        holdingCurrency: "USD",
        amount: 10,
        frequency: "MONTHLY",
        startDate: new Date().toISOString().slice(0, 10),
      },
    });
    expect(stuck.ok()).toBeTruthy();
    await page.goto(`/accounts/${id}`);
    // Holds the balance update back; the rule itself can still be created.
    await db.query("BEGIN");
    await db.query('SELECT 1 FROM "Account" WHERE id = $1 FOR NO KEY UPDATE', [id]);
    await addDepositRule(page);
    await page.waitForTimeout(1_500);
    await db.query("ROLLBACK");

    const main = page.getByRole("main");
    await expect(main.getByRole("button", { name: "Cash Balance $114,500. Edit" })).toBeVisible({
      timeout: 10_000,
    });
  } finally {
    await db.end();
    await page.request.delete(`/api/accounts/${id}`);
  }
});
