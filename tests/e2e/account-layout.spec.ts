import { expect, test } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

test("account pages show the layout and main action of their type", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium" || !hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture("e2e-account-layout@preview.local");
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    const { data } = await (await page.request.get("/api/accounts")).json();
    const accounts: { id: string; category: string }[] = Array.isArray(data) ? data : data.accounts;
    const open = async (category: string) => {
      await page.goto(`/accounts/${accounts.find((a) => a.category === category)!.id}`);
      await page.waitForLoadState("networkidle");
    };
    const main = page.locator("main");
    const dialog = page.getByRole("dialog");
    // Two frames: long enough for a wrong reset to reach the fields.
    const settle = () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );

    await test.step("a credit card shows debt and records payments", async () => {
      await open("CREDIT_CARD");
      await expect(main.getByRole("button", { name: "Amount owed $2,200. Edit" })).toBeVisible();
      // 2,200 of 47,200 owed on the card and the loan.
      await expect(main.getByText("4.7% of all liabilities")).toBeVisible();
      await expect(main.getByText(/holding|Cash Balance/i)).toHaveCount(0);

      await page.keyboard.press("n");
      await expect(dialog.getByRole("heading", { name: "Record payment or charge" })).toBeVisible();
      await expect(dialog.getByRole("combobox")).toContainText("Payment");
      await dialog.getByLabel("Amount").fill("200");
      // Pressing the key again, outside a text field, must not reset the form.
      await dialog.getByRole("button", { name: "Save" }).focus();
      await page.keyboard.press("n");
      await settle();
      await expect(dialog.getByLabel("Amount")).toHaveValue("200");
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(main.getByRole("button", { name: "Amount owed $2,000. Edit" })).toBeVisible();
    });

    await test.step("a home edits its value", async () => {
      await open("PROPERTY");
      await expect(main.getByText(/holding/i)).toHaveCount(0);
      await page.keyboard.press("n");
      const value = main.getByLabel("New balance");
      await expect(value).toBeFocused();
      await expect(value).toHaveValue("466,000");
      await expect(dialog).toHaveCount(0);

      const date = main.getByLabel("Occurred on");
      await date.fill("2026-01-15");
      await value.fill("467000");
      await main.getByRole("button", { name: "Save" }).focus();
      await page.keyboard.press("n");
      await settle();
      await expect(date).toHaveValue("2026-01-15");
      await expect(value).toHaveValue("467,000");
    });

    await test.step("a brokerage still adds holdings", async () => {
      await open("BROKERAGE");
      await expect(main.getByRole("button", { name: "Add Holding" }).first()).toBeVisible();
      await page.keyboard.press("n");
      await expect(dialog.getByRole("heading", { name: "Add Holding" })).toBeVisible();
    });
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
