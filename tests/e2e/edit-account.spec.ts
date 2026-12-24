import { expect, test } from "@playwright/test";

test("a card entered as an asset can be corrected to a liability", async ({ page, request }) => {
  const name = `E2E card ${Date.now()}`;
  const response = await request.post("/api/accounts", {
    data: { name, type: "ASSET", category: "BANK", currency: "USD", cashBalance: 300 },
  });
  const { id } = (await response.json()).data;
  try {
    // From the list menu: only the matching categories are offered.
    await page.goto("/accounts");
    await page
      .getByRole("button", { name: `Actions for ${name}` })
      .filter({ visible: true })
      .click();
    await page.getByRole("menuitem", { name: "Edit account" }).click();
    let dialog = page.getByRole("dialog", { name: "Edit account" });
    await expect(dialog.getByText("Past records are corrected too.")).toBeVisible();
    await expect(dialog.getByText("The currency can't be changed.")).toBeVisible();
    if (test.info().project.name === "Mobile Chrome") {
      for (const field of ["Name", "Type", "Category"]) {
        const box = await dialog.getByLabel(field).boundingBox();
        expect(box!.height, field).toBeGreaterThanOrEqual(44);
      }
    }
    await dialog.getByLabel("Category").click();
    await expect(page.getByRole("option", { name: "Vehicle" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Credit Card" })).toHaveCount(0);
    await page.getByRole("option", { name: "Bank" }).click();
    await dialog.getByLabel("Type").click();
    await page.getByRole("option", { name: "Liability" }).click();
    await expect(dialog.getByLabel("Category")).toContainText("Credit Card");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();

    // From the account page.
    await page.goto(`/accounts/${id}`);
    // While the page streams in, a hidden copy of its content can still be there.
    await expect(
      page.getByText("Liability", { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Edit account", exact: true }).click();
    dialog = page.getByRole("dialog", { name: "Edit account" });
    await dialog.getByLabel("Name").fill(`${name} gold`);
    // Not every conflict is about holdings.
    const message = "Account changed while updating; please retry";
    await page.route(`**/api/accounts/${id}`, (route) =>
      route.fulfill({ status: 409, json: { error: { message } } }),
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(message)).toBeVisible();
    await page.unroute(`**/api/accounts/${id}`);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { name: `${name} gold` })).toBeVisible();

    const saved = (await (await request.get(`/api/accounts/${id}`)).json()).data;
    expect(saved).toMatchObject({ type: "LIABILITY", category: "CREDIT_CARD" });
    expect(Number(saved.cashBalance)).toBe(300);
  } finally {
    await request.delete(`/api/accounts/${id}`, { maxRetries: 2 });
  }
});

test("the new-account form offers only categories that fit the type", async ({ page }) => {
  await page.goto("/accounts?quick=account");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type").click();
  await page.getByRole("option", { name: "Liability" }).click();
  await dialog.getByLabel("Category").click();
  await expect(page.getByRole("option")).toHaveText(["Credit Card", "Loan", "Mortgage", "Other"]);
});
