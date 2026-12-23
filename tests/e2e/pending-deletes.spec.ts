import { loadEnvConfig } from "@next/env";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
  type Route,
} from "@playwright/test";
import pg from "pg";

loadEnvConfig(process.cwd());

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

// Signing out this often would use up the sign-in limit per address of other specs.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.102" } });

test.beforeEach(({}, testInfo) => {
  // On a phone the settings page is the only way to sign out.
  const onPhone = testInfo.title.includes("from the settings");
  test.skip(testInfo.project.name !== "chromium" && !onPhone, "Desktop-only data mutation flow");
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

test("selling a holding right after deleting another one does both", async ({ page }) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await addHolding(page.request, id);
    const other = { symbol: "E2ESELL", name: "Other", assetType: "STOCK", currency: "USD" };
    await page.request.post(`/api/accounts/${id}/holdings`, {
      data: { ...other, quantity: 4, unitPrice: 100, payFromCash: true },
    });
    await page.goto(`/accounts/${id}`);
    await deleteHolding(page);

    const row = page.getByRole("row").filter({ hasText: "Other" });
    await row.hover();
    await row.getByRole("button", { name: "Holding actions for E2ESELL" }).click();
    await page.getByRole("menuitem", { name: "Sell" }).click();
    const dialog = page.getByRole("dialog", { name: "Sell E2ESELL" });
    await dialog.getByLabel("Quantity to sell").fill("1");
    await dialog.getByLabel("Price per share").fill("150");
    const order: string[] = [];
    page.on("requestfinished", (request) => {
      if (request.method() === "DELETE" || request.url().endsWith("/sell")) {
        order.push(request.method());
      }
    });
    await dialog.getByRole("button", { name: "Sell" }).click();
    await expect(dialog).not.toBeVisible();
    // The delete is done, so Undo is no longer offered.
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
    expect(order).toEqual(["DELETE", "POST"]);
    expect(await quantities(page.request, id)).toEqual([3]);
    expect(await cash(page.request, id)).toBe(750);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a delete made before the messages have loaded still offers Undo", async ({ page }) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await addHolding(page.request, id);
    let load = () => {};
    const loading = new Promise<void>((resolve) => (load = resolve));
    await page.route("**/_next/static/chunks/**", async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes("toaster group")) await loading;
      await route.fulfill({ response, body });
    });
    // The page's load event would wait for the file that is held back.
    await page.goto(`/accounts/${id}`, { waitUntil: "domcontentloaded" });
    const row = page.getByRole("row").filter({ hasText: "Again" });
    const remove = page.getByRole("menuitem", { name: "Delete" });
    await expect(async () => {
      if (!(await remove.isVisible())) {
        await row.getByRole("button", { name: "Holding actions for E2EPEND" }).click();
      }
      await expect(remove).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
    await remove.click();
    await expect(row).toHaveCount(0);
    load();
    await page.getByRole("button", { name: "Undo" }).click({ timeout: 5_000 });
    await expect(row).toHaveCount(1);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("an account can become a debt right after its last holding was deleted", async ({ page }) => {
  const id = await createBrokerage(page.request, 1000);
  try {
    await addHolding(page.request, id);
    await page.goto(`/accounts/${id}`);
    await deleteHolding(page);

    await page.getByRole("button", { name: "Edit account", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Edit account" });
    await dialog.getByLabel("Type").click();
    await page.getByRole("option", { name: "Liability" }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).not.toBeVisible();
    expect(await read(page.request, `/api/accounts/${id}`)).toMatchObject({ type: "LIABILITY" });
    expect(await cash(page.request, id)).toBe(1000);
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

/** Every way to sign out. */
const signOut = {
  settings: async (page: Page) => {
    if (page.viewportSize()!.width < 768) {
      await page.locator("header").getByRole("link", { name: "Settings" }).click();
    } else {
      await page.getByRole("button", { name: "Profile menu" }).filter({ visible: true }).click();
      await page.getByRole("menuitem", { name: "Settings" }).click();
    }
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByRole("main").getByRole("button", { name: "Sign Out" }).click();
  },
  "profile menu": async (page: Page) => {
    await page.getByRole("button", { name: "Profile menu" }).filter({ visible: true }).click();
    await page.getByRole("menuitem", { name: "Sign Out" }).click();
  },
  "command palette": async (page: Page) => {
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox").fill("Sign Out");
    await dialog.getByRole("option", { name: "Sign Out" }).click();
  },
};

const hasSession = async (page: Page) =>
  (await page.context().cookies()).some((cookie) => /session-token/.test(cookie.name));

/** The page loses its session; this copy of it checks the result and cleans up. */
async function copySession(page: Page, browser: Browser) {
  return browser.newContext({ storageState: await page.context().storageState() });
}

for (const [from, press] of Object.entries(signOut)) {
  test(`signing out from the ${from} still carries out a pending delete`, async ({
    page,
    browser,
  }) => {
    const id = await createBrokerage(page.request, 500);
    const other = await copySession(page, browser);
    try {
      await deposit500(page.request, id);
      await page.goto(`/accounts/${id}`);
      await deleteDeposit(page);
      await press(page);
      await expect(page).toHaveURL(/\/login$/);
      expect(await hasSession(page)).toBe(false);
      await expect.poll(() => cash(other.request, id), { timeout: 5_000 }).toBe(500);
    } finally {
      await other.request.delete(`/api/accounts/${id}`);
      await other.close();
    }
  });

  test(`signing out from the ${from} does not wait for a delete without an answer`, async ({
    page,
    browser,
  }) => {
    const id = await createBrokerage(page.request, 500);
    const other = await copySession(page, browser);
    try {
      await deposit500(page.request, id);
      await page.route(`**/api/accounts/${id}/transactions/*`, (route) =>
        route.request().method() === "DELETE" ? undefined : route.fallback(),
      );
      await page.goto(`/accounts/${id}`);
      await deleteDeposit(page);
      await press(page);
      await expect(page.getByText("Signing out…").filter({ visible: true }).first()).toBeVisible();
      await expect(page).toHaveURL(/\/login/, { timeout: 10_000 });
      expect(await hasSession(page)).toBe(false);
      await expect(page.getByText(/entry you deleted may still be there/)).toBeVisible();
    } finally {
      await other.request.delete(`/api/accounts/${id}`);
      await other.close();
    }
  });
}

test("a delete that fails does not keep the user signed in", async ({ page, browser }) => {
  const id = await createBrokerage(page.request, 500);
  const other = await copySession(page, browser);
  try {
    await deposit500(page.request, id);
    await addHolding(page.request, id);
    await page.route(`**/api/accounts/${id}/**`, (route) =>
      route.request().method() === "DELETE"
        ? route.fulfill({ status: 500, body: "" })
        : route.fallback(),
    );
    await page.goto(`/accounts/${id}`);
    // Two of them: one press deals with both.
    await deleteHolding(page);
    await deleteDeposit(page);
    await signOut["profile menu"](page);
    await expect(page).toHaveURL(/\/login/);
    expect(await hasSession(page)).toBe(false);
    await expect(page.getByText(/entry you deleted may still be there/)).toBeVisible();
  } finally {
    await other.request.delete(`/api/accounts/${id}`);
    await other.close();
  }
});

test("a delete answered after signing out does not sign the user in again", async ({
  page,
  browser,
}) => {
  test.skip(!process.env.DATABASE_URL, "Needs the database to delay the delete");
  const id = await createBrokerage(page.request, 500);
  const other = await copySession(page, browser);
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await deposit500(page.request, id);
    await page.goto(`/accounts/${id}`);
    await deleteDeposit(page);
    // The server has the request, but cannot finish it.
    await db.query("BEGIN");
    await db.query('SELECT 1 FROM "Account" WHERE id = $1 FOR NO KEY UPDATE', [id]);
    await signOut["profile menu"](page);
    await expect(page).toHaveURL(/\/login/, { timeout: 10_000 });
    await db.query("ROLLBACK");
    // Now it answers.
    await expect.poll(() => cash(other.request, id), { timeout: 5_000 }).toBe(500);
    await page.waitForTimeout(500);
    expect(await hasSession(page)).toBe(false);
    await page.goto("/accounts");
    await expect(page).toHaveURL(/\/login/);
  } finally {
    await db.end();
    await other.request.delete(`/api/accounts/${id}`);
    await other.close();
  }
});

for (const [problem, answer] of Object.entries({
  offline: (route: Route) => route.abort(),
  "with too many requests": (route: Route) =>
    route.fulfill({ status: 429, json: { error: { message: "Too many requests" } } }),
})) {
  test(`signing out ${problem} says so and shows the finished delete`, async ({ page }) => {
    const id = await createBrokerage(page.request, 500);
    try {
      await deposit500(page.request, id);
      await page.goto(`/accounts/${id}`);
      await deleteDeposit(page);
      await page.route("**/api/auth/signout", answer);
      await signOut["profile menu"](page);
      await expect(page.getByText(/Couldn't sign out/)).toBeVisible();
      await expect(
        page.getByRole("main").getByRole("button", { name: "Cash Balance $500. Edit" }),
      ).toBeVisible();
    } finally {
      await page.request.delete(`/api/accounts/${id}`);
    }
  });
}

test("the edit form stays open while a pending delete is carried out first", async ({ page }) => {
  const id = await createBrokerage(page.request, 500);
  try {
    await deposit500(page.request, id);
    await addHolding(page.request, id);
    await page.goto(`/accounts/${id}`);
    await deleteDeposit(page);
    await page.getByRole("button", { name: /^Transaction actions for E2EPEND/ }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Edit Transaction" });
    await dialog.getByLabel("Note").fill("kept");
    // The list reload after the delete, and the save, take their time.
    const reload = page.waitForRequest(/\/transactions\?limit/);
    await page.route(/\/transactions\?limit/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.fallback();
    });
    await page.route(`**/api/accounts/${id}/transactions/*`, (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({ status: 500, body: "" })
        : route.fallback(),
    );
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await reload;
    await expect(page.getByText("Failed to update transaction")).toBeVisible();
    await expect(dialog).toBeVisible({ timeout: 300 });
    await expect(dialog.getByLabel("Note")).toHaveValue("kept");
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});
