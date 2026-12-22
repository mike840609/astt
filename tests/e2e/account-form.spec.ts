import { expect, test } from "@playwright/test";

// The balance field disappears for brokerage and crypto accounts, whose value
// comes from holdings. An amount typed before the switch must not be saved.
test("a balance typed before switching to a brokerage account is not saved", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop-only data mutation flow");

  await page.goto("/accounts");
  // Empty accounts show the onboarding "Add account"; populated ones the header "Add Account".
  await page
    .getByRole("button", { name: /^add account$/i })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(`E2E hidden balance ${Date.now()}`);
  await dialog.getByLabel("Cash Balance").fill("123456");
  await dialog.getByLabel("Category").click();
  await page.getByRole("option", { name: "Brokerage" }).click();
  await expect(dialog.getByLabel("Cash Balance")).toHaveCount(0);

  const [response] = await Promise.all([
    page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/accounts" && res.request().method() === "POST",
    ),
    dialog.getByRole("button", { name: "Create Account" }).click(),
  ]);
  const { data: account } = (await response.json()) as {
    data: { id: string; cashBalance: number | string };
  };
  try {
    expect(Number(account.cashBalance)).toBe(0);
  } finally {
    await page.request.delete(`/api/accounts/${account.id}`);
  }
});
