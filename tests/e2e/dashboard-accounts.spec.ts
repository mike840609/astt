import { expect, test } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

test("desktop summary keeps its annual comparisons and recent weeks after resizing", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile || !hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture("e2e-dashboard-weeks@preview.local");
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1680, height: 1000 });
    await page.goto("/");
    const summary = page.getByTestId("dashboard-highlight");
    await expect(summary.locator("dt")).toHaveText([
      "This week",
      "This month",
      "This year",
      "Past year",
    ]);
    const labels = page.getByTestId("balance-composition").locator("dt");
    await expect(labels).toHaveText(["Assets", "Liabilities"]);
    await expect(labels.first()).toHaveCSS("position", "static");
    const grid = page.getByRole("grid", { name: /net worth activity/ });
    const today = grid.getByRole("gridcell", { name: /today/ });
    await expect(today).toBeInViewport();
    const earlier = page.getByRole("button", { name: "Show earlier weeks" });
    const later = page.getByRole("button", { name: "Show later weeks" });
    // All twelve months fit, but the fixture has older records to page back to.
    await expect(earlier).toBeEnabled();
    await expect(later).toBeDisabled();
    await page.setViewportSize({ width: 1024, height: 1000 });
    await expect(earlier).toBeVisible();
    await expect(today).toBeInViewport();
    const goBack = await earlier.isEnabled();
    const initialX = (await grid.boundingBox())!.x;
    await (goBack ? earlier : later).click();
    await expect.poll(async () => (await grid.boundingBox())!.x).not.toBe(initialX);
    await expect(goBack ? later : earlier).toBeEnabled();
    await page.setViewportSize({ width: 1680, height: 1000 });
    await expect(later).toBeDisabled();
    await expect(today).toBeInViewport();
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});

test("account details align with the summary and expand when only cash and debt remain", async ({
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
    const row = main.getByTestId("dashboard-accounts-row");
    const accounts = row.locator("section");
    const table = accounts.getByRole("table", { name: "All Accounts" });
    const concentration = row.getByTestId("portfolio-concentration-row");
    const reveal = async () => {
      await expect(main.getByTestId("net-worth-card").filter({ visible: true })).toBeVisible();
      if (isMobile) {
        await expect
          .poll(async () => {
            await main.evaluate((node) => {
              node.scrollTop = node.scrollHeight;
            });
            return row.isVisible();
          })
          .toBe(true);
      }
      await expect(accounts.getByRole("heading", { name: "All Accounts" })).toBeVisible();
    };
    await reveal();
    await expect(concentration.getByRole("listitem")).toHaveCount(2);
    // Content above can still load between two measurements, so measure again until it settles.
    await expect(async () => {
      const left = (await accounts.boundingBox())!;
      const right = (await concentration.boundingBox())!;
      if (isMobile) {
        expect(right.y + right.height).toBeLessThan(left.y);
        expect(left.width).toBeCloseTo(right.width);
        return;
      }
      const summary = (await main
        .getByTestId("net-worth-card")
        .filter({ visible: true })
        .boundingBox())!;
      const highlight = (await main.getByTestId("dashboard-highlight").boundingBox())!;
      expect(left.width).toBeCloseTo(summary.width);
      expect(right.x).toBeCloseTo(highlight.x);
      expect(right.width).toBeCloseTo(highlight.width);
      expect(left.y).toBeCloseTo(right.y);
      expect(right.height).toBeLessThan(left.height);
    }).toPass({ timeout: 5_000 });
    if (isMobile) {
      await expect(table).toHaveCount(0);
    } else {
      const positions = await concentration
        .getByRole("listitem")
        .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
      expect(positions[1].top).toBeGreaterThan(positions[0].bottom);

      const groups = table.locator("tbody");
      await expect(groups).toHaveCount(2);
      const assets = groups.first().getByRole("link");
      const debts = groups.last().getByRole("link");
      await expect(assets).toHaveCount(5);
      await expect(debts).toHaveCount(2);
      await expect(table.locator("progress")).toHaveCount(7);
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
      await page.keyboard.press("Control+;");
      await expect(table).toContainText("***");
      await expect(table.locator("progress")).toHaveCount(0);
      await page.keyboard.press("Control+;");
      await expect(table.locator("progress")).toHaveCount(7);

      const overview = main.getByTestId("portfolio-overview-row");
      const chart = overview.getByRole("img", { name: /Portfolio composition for/ });
      const home = overview.getByRole("button", { name: /E2E Analysis QA Home/ });
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect
        .poll(async () => {
          const plot = await chart.boundingBox();
          return plot && (await home.boundingBox())!.x >= plot.x + plot.width;
        })
        .toBe(true);
      await page.setViewportSize({ width: 1024, height: 900 });
      await expect
        .poll(async () => {
          const plot = await chart.boundingBox();
          return plot && plot.width > 400 && (await home.boundingBox())!.y >= plot.y + plot.height;
        })
        .toBe(true);
      await home.click();
      await overview
        .getByRole("button", { name: /Show all accounts from .* Home holdings/ })
        .click();
      await expect(home).toBeVisible();
    }

    const propertyLinks = accounts.getByRole("link", { name: /E2E Analysis QA (Home|Vehicle)/ });
    await expect(propertyLinks).toHaveCount(2);
    const ids = await propertyLinks.evaluateAll((links) =>
      links.map((link) => link.getAttribute("href")!.split("/").pop()),
    );
    const deleted = await page.request.delete("/api/accounts", { data: { ids } });
    expect(deleted.ok()).toBe(true);
    if (!isMobile) {
      // A final bounding box misses a table or calendar that showed up, fell
      // back to its skeleton during hydration, then reappeared. Ignore hidden
      // copies of the dashboard that Next streams into the document.
      await page.addInitScript(() => {
        for (const selector of [
          '[data-testid="dashboard-accounts-row"] table',
          '[role="grid"][aria-rowcount="7"]',
        ]) {
          let shown = false;
          const sample = () => {
            const visible = Array.from(document.querySelectorAll(selector)).some(
              (node) => node.getClientRects().length > 0,
            );
            if (shown && !visible) {
              performance.mark("dashboard-content-lost", { detail: selector });
              return;
            }
            shown = visible;
            if (performance.now() < 15_000) requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }
      });
    }
    await page.reload();
    await reveal();
    await expect(concentration).toHaveCount(0);
    if (!isMobile) {
      // Exercise a handler so the check runs after hydration.
      const name = table.getByRole("columnheader", { name: "Account", exact: true });
      await name.getByRole("button").click();
      await expect(name).toHaveAttribute("aria-sort", "ascending");
      await expect(main.getByRole("grid", { name: /net worth activity/ })).toBeVisible();
      expect(
        await page.evaluate(() =>
          performance
            .getEntriesByName("dashboard-content-lost")
            .map((mark) => (mark as PerformanceMark).detail),
        ),
      ).toEqual([]);
    }
    expect((await accounts.boundingBox())!.width).toBeCloseTo((await row.boundingBox())!.width);
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
