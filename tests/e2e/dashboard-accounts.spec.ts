import { expect, test } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

test("desktop summary keeps its annual comparisons and links to the full history", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile || !hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture("e2e-dashboard-weeks@preview.local");
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.setViewportSize({ width: 1680, height: 1000 });
    await page.goto("/");
    const summary = page.getByTestId("dashboard-highlight");
    await expect(summary.locator("dt")).toHaveText([
      "This week",
      "This month",
      "This year",
      "Past year",
    ]);
    const main = page.getByRole("main");
    await expect(main.getByRole("grid")).toHaveCount(0);
    await main.getByRole("link", { name: "View full history" }).click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.getByRole("grid", { name: /net worth activity/ })).toBeVisible();
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});

test("the account list adds up to net worth and drops the positions of a cash-only user", async ({
  page,
  isMobile,
}) => {
  test.skip(!hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture(
    `e2e-dashboard-accounts-${isMobile ? "mobile" : "desktop"}@preview.local`,
  );
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const main = page.getByRole("main");
    const accounts = main.getByTestId("dashboard-accounts");
    const table = accounts.getByRole("table", { name: "All Accounts" });
    const overview = main.getByTestId("portfolio-overview-row");
    const concentration = overview.getByTestId("portfolio-concentration-row");
    const reveal = async () => {
      await expect(main.getByTestId("net-worth-card").filter({ visible: true })).toBeVisible();
      if (isMobile) {
        await expect
          .poll(async () => {
            await main.evaluate((node) => {
              node.scrollTop = node.scrollHeight;
            });
            return overview.isVisible();
          })
          .toBe(true);
      }
      await expect(accounts.getByText("All Accounts", { exact: true })).toBeVisible();
    };
    await reveal();
    await expect(concentration.getByRole("listitem")).toHaveCount(2);
    if (isMobile) {
      await expect(table).toHaveCount(0);
      await expect(accounts.getByRole("listitem")).toHaveCount(7);
    } else {
      const groups = table.locator("tbody");
      await expect(groups).toHaveCount(2);
      const assets = groups.first().getByRole("link");
      const debts = groups.last().getByRole("link");
      await expect(assets).toHaveCount(5);
      await expect(debts).toHaveCount(2);
      const name = table.getByRole("columnheader", { name: "Account", exact: true });
      await name.getByRole("button").click();
      await expect(name).toHaveAttribute("aria-sort", "ascending");
      await expect(assets.first()).toHaveText("E2E Analysis QA Brokerage");
      await expect(debts.first()).toHaveText("E2E Analysis QA Card");
      await name.getByRole("button").click();
      await expect(name).toHaveAttribute("aria-sort", "descending");
      await expect(assets.first()).toHaveText("E2E Analysis QA Vehicle");
      await table.getByRole("button", { name: "Share" }).click();
      await expect(assets.first()).toHaveText("E2E Analysis QA Home");
      await expect(debts.first()).toHaveText("E2E Analysis QA Loan");

      // The foot of the table is the headline total.
      const headline = await main
        .getByTestId("net-worth-total")
        .filter({ visible: true })
        .locator("[title]")
        .first()
        .getAttribute("title");
      await expect(table.locator("tfoot td").last()).toContainText(headline!);
      await page.keyboard.press("Control+;");
      await expect(table).toContainText("***");
      await expect(table).not.toContainText("$");
      await page.keyboard.press("Control+;");
      await expect(table).not.toContainText("***");
    }

    const propertyLinks = accounts.getByRole("link", { name: /E2E Analysis QA (Home|Vehicle)/ });
    await expect(propertyLinks).toHaveCount(2);
    const ids = await propertyLinks.evaluateAll((links) =>
      links.map((link) => link.getAttribute("href")!.split("/").pop()),
    );
    const deleted = await page.request.delete("/api/accounts", { data: { ids } });
    expect(deleted.ok()).toBe(true);
    await page.reload();
    await reveal();
    await expect(concentration).toHaveCount(0);
    await expect(overview.getByText("Asset Allocation", { exact: true })).toBeVisible();
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
