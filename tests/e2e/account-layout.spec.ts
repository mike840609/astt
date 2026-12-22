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
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(main.getByRole("button", { name: "Amount owed $2,000. Edit" })).toBeVisible();
    });

    await test.step("a home edits its value", async () => {
      await open("PROPERTY");
      await expect(main.getByText(/holding/i)).toHaveCount(0);
      await page.keyboard.press("n");
      await expect(main.getByPlaceholder("466,000")).toBeFocused();
      await expect(dialog).toHaveCount(0);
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
