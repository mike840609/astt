import { test, expect } from "@playwright/test";

for (const category of ["BANK", "BROKERAGE"]) {
  test(`quick balance keeps ${category} private and opens once`, async ({ page, request }) => {
    const response = await request.post("/api/accounts", {
      data: {
        name: `E2E quick ${category} ${Date.now()}`,
        type: "ASSET",
        category,
        currency: "USD",
        cashBalance: 98765,
      },
    });
    expect(response.status()).toBe(201);
    const { id } = (await response.json()).data;
    try {
      await page.addInitScript(() => localStorage.setItem("asset-tracker:v1:privacy-mode", "true"));
      await page.goto(`/accounts/${id}?quick=balance&other=1`);
      await expect(page.getByPlaceholder("Enter new balance")).toBeVisible({ timeout: 15000 });
      await expect(page).toHaveURL(/\?other=1$/);
      await page.reload();
      await expect(page.getByRole("button", { name: /\*\*\*.*Edit/ }).first()).toBeVisible();
      await expect(page.getByPlaceholder("Enter new balance")).toHaveCount(0);
    } finally {
      await request.delete(`/api/accounts/${id}`, { maxRetries: 2 });
    }
  });
}

test("a zero cash amount gets an inline error and correction clears it", async ({
  page,
  request,
}) => {
  const response = await request.post("/api/accounts", {
    data: {
      name: `E2E cash ${Date.now()}`,
      type: "ASSET",
      category: "BANK",
      currency: "USD",
      cashBalance: 100,
    },
  });
  expect(response.status()).toBe(201);
  const { id } = (await response.json()).data;
  try {
    await page.goto(`/accounts/${id}?quick=cash`);
    const dialog = page.getByRole("dialog", { name: "Record deposit or withdrawal" });
    const amount = dialog.locator("#one-off-cash-amount");
    const posts: string[] = [];
    await page.route(`**/api/accounts/${id}/cash-transactions`, async (route) => {
      if (route.request().method() === "POST") posts.push(route.request().postData() ?? "");
      await route.fulfill({ status: 400, json: {} });
    });
    await amount.fill("0");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    await expect(amount).toHaveAccessibleDescription("Enter an amount greater than 0.");
    await expect(amount).toBeFocused();
    await amount.press("Enter");
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    await amount.fill("0.000000001");
    await amount.press("Enter");
    await expect(amount).toHaveAccessibleDescription(
      "Use up to 15 whole digits and 8 decimal places.",
    );
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(amount).toHaveValue("0.000000001");
    expect(posts).toEqual([]);
    await amount.fill("0.00000001");
    await amount.blur();
    await expect(amount).toHaveValue("0.00000001");
    await expect(amount).not.toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  } finally {
    await request.delete(`/api/accounts/${id}`);
  }
});
