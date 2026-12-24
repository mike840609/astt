import { expect, test, type Page } from "@playwright/test";
import { openRowMenu } from "./row-menu";

async function createAccountWithHolding(page: Page) {
  const created = await page.request.post("/api/accounts", {
    data: {
      name: `E2E edit holding ${Date.now()}`,
      type: "ASSET",
      category: "BROKERAGE",
      currency: "USD",
      cashBalance: 0,
    },
  });
  expect(created.ok()).toBeTruthy();
  const { data: account } = (await created.json()) as { data: { id: string } };
  const holding = await page.request.post(`/api/accounts/${account.id}/holdings`, {
    data: {
      symbol: "AAPL",
      name: "Apple Inc.",
      quantity: 5,
      assetType: "STOCK",
      currency: "USD",
      unitPrice: 100,
    },
  });
  expect(holding.ok()).toBeTruthy();
  return account.id;
}

async function openEdit(page: Page) {
  const trigger = page.getByRole("button", { name: "Holding actions for AAPL" });
  await openRowMenu(trigger);
  await page.getByRole("menuitem", { name: "Edit" }).click();
  return trigger;
}

test("editing a holding on a phone opens a bottom sheet that protects unsaved changes", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "Mobile Chrome", "Phone form");

  const accountId = await createAccountWithHolding(page);
  try {
    await page.goto(`/accounts/${accountId}`);
    const trigger = await openEdit(page);

    const sheet = page.locator('[data-slot="drawer-content"]');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("heading", { name: "Edit Holding" })).toBeVisible();
    const viewport = page.viewportSize()!;
    await expect
      .poll(async () => {
        const box = (await sheet.boundingBox())!;
        return [Math.round(box.x), Math.round(box.width), Math.round(box.y + box.height)];
      })
      .toEqual([0, viewport.width, viewport.height]);
    for (const control of [
      sheet.getByRole("button", { name: "Reset" }),
      sheet.getByLabel("Name", { exact: true }),
      sheet.getByLabel("Asset Type"),
      sheet.getByRole("button", { name: "Cancel" }),
      sheet.getByRole("button", { name: "Save Changes" }),
    ]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    // No field is focused on opening, so the keyboard does not cover the sheet.
    await expect(sheet.getByLabel("Number of Shares")).not.toBeFocused();

    // Nothing was changed: it closes without a question and focus goes back.
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await openEdit(page);
    await sheet.getByLabel("Number of Shares").fill("7");
    await page.keyboard.press("Escape");
    const discard = page.getByRole("alertdialog", { name: "Discard changes?" });
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "Keep editing" }).click();
    await expect(sheet.getByLabel("Number of Shares")).toHaveValue("7");

    await sheet.getByRole("button", { name: "Cancel" }).click();
    await discard.getByRole("button", { name: "Discard" }).click();
    await expect(sheet).toHaveCount(0);

    // A discarded change does not come back, and a saved one does.
    await openEdit(page);
    await expect(sheet.getByLabel("Number of Shares")).toHaveValue("5");
    await sheet.getByLabel("Number of Shares").fill("8");
    const saved = page.waitForRequest((request) => request.method() === "PATCH");
    await sheet.getByRole("button", { name: "Save Changes" }).click();
    expect((await saved).postDataJSON()).toMatchObject({ quantity: 8 });
    await expect(sheet).toHaveCount(0);
  } finally {
    await page.request.delete(`/api/accounts/${accountId}`);
  }
});

test("editing a holding on a desktop keeps the centered dialog", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop form");

  const accountId = await createAccountWithHolding(page);
  try {
    await page.goto(`/accounts/${accountId}`);
    const trigger = await openEdit(page);

    const dialog = page.locator('[data-slot="dialog-content"]');
    await expect(dialog).toBeVisible();
    await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0);
    await dialog.getByLabel("Number of Shares").fill("7");
    await page.keyboard.press("Escape");
    const discard = page.getByRole("alertdialog", { name: "Discard changes?" });
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "Discard" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  } finally {
    await page.request.delete(`/api/accounts/${accountId}`);
  }
});
