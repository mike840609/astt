import { expect, type Locator } from "@playwright/test";

/** A click before the page is interactive does nothing, so click until the menu is open. */
export async function openRowMenu(trigger: Locator) {
  const menu = trigger.page().getByRole("menu");
  await expect(async () => {
    if (!(await menu.isVisible())) {
      await trigger.filter({ visible: true }).click({ timeout: 2_000 });
    }
    await expect(menu).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}
