import { expect, test } from "@playwright/test";

test("purchases are offered only in accounts that can hold investments", async ({
  page,
  isMobile,
}) => {
  const stamp = Date.now();
  const ids: Record<string, string> = {};
  try {
    for (const category of ["BROKERAGE", "OTHER", "PROPERTY", "VEHICLE"]) {
      const created = await page.request.post("/api/accounts", {
        data: {
          name: `E2E buy ${stamp} ${category}`,
          type: "ASSET",
          category,
          currency: "USD",
          cashBalance: 100,
        },
      });
      expect(created.status()).toBe(201);
      ids[category] = (await created.json()).data.id;
    }

    await page.goto("/");
    const expectChoices = async (role: "menuitem" | "option") => {
      const choice = (category: string) =>
        page.getByRole(role, { name: new RegExp(`${stamp} ${category}`) });
      await expect(choice("BROKERAGE")).toBeVisible();
      await expect(choice("OTHER")).toBeVisible();
      await expect(choice("PROPERTY")).toHaveCount(0);
      await expect(choice("VEHICLE")).toHaveCount(0);
    };
    // A click before the page is interactive does nothing.
    const buy = page.getByRole(isMobile ? "option" : "menuitem", { name: "Record purchase" });
    const open = page
      .getByRole("button", { name: isMobile ? /^Search accounts/ : "Quick add" })
      .filter({ visible: true });
    await expect(async () => {
      if (!(await buy.isVisible())) await open.click({ timeout: 2_000 });
      await expect(buy).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
    await buy.click();
    await expectChoices(isMobile ? "option" : "menuitem");

    if (!isMobile) {
      await page.goto("/");
      const command = page.getByRole("option", { name: "Record purchase" });
      await expect(async () => {
        if (!(await command.isVisible())) await page.keyboard.press("Control+k");
        await expect(command).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 15_000 });
      await command.click();
      await expectChoices("option");
    }

    const form = page.getByRole("dialog", { name: "Add Holding" });
    await page.goto(`/accounts/${ids.OTHER}?quick=buy`);
    await expect(form).toBeVisible();
    await page.goto(`/accounts/${ids.PROPERTY}?quick=buy`);
    // The link was handled once the address is clean.
    await expect(page).toHaveURL(new RegExp(`/accounts/${ids.PROPERTY}$`));
    await expect(form).toHaveCount(0);
  } finally {
    for (const id of Object.values(ids)) await page.request.delete(`/api/accounts/${id}`);
  }
});
