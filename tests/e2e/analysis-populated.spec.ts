import { expect, test } from "@playwright/test";
import {
  cleanupAnalysisFixture,
  authenticateAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
  setAnalysisFixtureLocale,
} from "./analysis-fixture";

test.describe.configure({ mode: "serial" });

test("analysis renders populated desktop charts without layout overflow", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Populated Analysis QA is desktop-only.");
  test.skip(!hasAnalysisFixtureDatabase(), "Populated Analysis QA requires DATABASE_URL.");

  const fixture = await seedAnalysisFixture();

  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/analysis");

    await expect(
      page.getByText("Assets vs. Liabilities by Month").filter({ visible: true }),
    ).toBeVisible({
      timeout: 20_000,
    });
    const lastYear = Number(fixture.snapshotDates.at(-1)!.slice(0, 4)) - 1;
    await expect(page.getByText(`Since Dec 1, ${lastYear}`, { exact: true })).toBeVisible();
    await page.mouse.wheel(0, 1200);
    // Section headings carry the active range as a suffix (e.g. "Composition YTD"),
    // so anchor at the start to avoid matching "Cash Flow Decomposition".
    await expect(page.getByRole("heading", { name: /^Movement/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Composition/ })).toBeVisible();
    await expect(page.getByText("Performance Attribution")).toBeVisible();

    const allRangeResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/analysis/series?range=All") && response.status() === 200,
    );
    await page.getByRole("button", { name: "All", exact: true }).click();
    await allRangeResponse;
    await page.mouse.wheel(0, 1200);
    // Liabilities are excluded from the category trend, so the fixture's 5 asset
    // categories all fit and the "top N of M" caption doesn't apply.
    await expect(page.getByText("Category totals use each month's latest snapshot.")).toBeVisible();
    await page.getByRole("button", { name: "YTD", exact: true }).click();
    await expect(page.getByRole("button", { name: "YTD", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // A range can be selected before its animated chart subtree has mounted.
    // Keep the same five-chart requirement, and measure the settled layout.
    await expect(page.locator(".recharts-surface").nth(4)).toBeAttached();
    await expect(page.getByText(`Since Dec 1, ${lastYear}`, { exact: true })).toBeVisible();
    const layout = await page.evaluate(() => {
      const documentElement = document.documentElement;
      const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-slot="card"]')).map(
        (card) => {
          const rect = card.getBoundingClientRect();
          return {
            text: card.textContent ?? "",
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        },
      );

      function cardHeight(title: string) {
        return cards.find((card) => card.text.includes(title))?.height ?? 0;
      }

      return {
        chartCount: document.querySelectorAll(".recharts-surface").length,
        hasHorizontalOverflow: documentElement.scrollWidth > documentElement.clientWidth,
        movementHeightDiff: Math.abs(
          cardHeight("Cash Flow Decomposition") - cardHeight("Cumulative Growth"),
        ),
        compositionHeightDiff: Math.abs(
          cardHeight("Category Trend") - cardHeight("Performance Attribution"),
        ),
      };
    });

    expect(layout.hasHorizontalOverflow).toBeFalsy();
    expect(layout.chartCount).toBeGreaterThanOrEqual(5);
    expect(layout.movementHeightDiff).toBeLessThanOrEqual(8);
    expect(layout.compositionHeightDiff).toBeLessThanOrEqual(8);

    await testInfo.attach("analysis-populated-desktop", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});

function oldestMonthLabel(snapshotDates: readonly string[], locale: string): string {
  const oldestDate = snapshotDates[0];
  if (!oldestDate) throw new Error("Analysis fixture must contain at least one snapshot date.");
  return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(
    new Date(`${oldestDate}T00:00:00.000Z`),
  );
}

test("analysis falls back to the server default range for an unknown persisted range", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Populated Analysis QA is desktop-only.");
  test.skip(!hasAnalysisFixtureDatabase(), "Populated Analysis QA requires DATABASE_URL.");
  const fixture = await seedAnalysisFixture();

  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await setAnalysisFixtureLocale(page.context(), "en-US");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() =>
      sessionStorage.setItem("asset-tracker:range:analysis-view", "BOGUS_RANGE"),
    );
    await page.goto("/analysis");
    await expect(page.getByRole("heading", { name: /^Movement/ })).toBeVisible({
      timeout: 20_000,
    });
    const rangeControl = page.locator('[aria-label="Analysis"]');
    const activeRangeButton = rangeControl.getByRole("button", { pressed: true });
    await expect(activeRangeButton).toHaveCount(1);
    expect(await activeRangeButton.innerText()).toBe(fixture.expectedDefaultRange);
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});

test("loads deferred charts after selecting a missing range before scrolling", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Populated Analysis QA is desktop-only.");
  test.skip(!hasAnalysisFixtureDatabase(), "Populated Analysis QA requires DATABASE_URL.");

  const fixture = await seedAnalysisFixture();

  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/analysis");

    await expect(
      page.getByText("Assets vs. Liabilities by Month").filter({ visible: true }),
    ).toBeVisible({
      timeout: 20_000,
    });

    const allRangeResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/analysis/series?range=All") && response.status() === 200,
    );
    await page.getByRole("button", { name: "All", exact: true }).click();
    await allRangeResponse;

    const movementSection = page.getByRole("heading", { name: /^Movement/ });
    await movementSection.scrollIntoViewIfNeeded();

    await expect(page.getByText("Cash Flow Decomposition")).toBeVisible();
    await expect(page.getByText("Performance Attribution")).toBeVisible();
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});

test("renders both locales' month labels from one cached payload", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Populated Analysis QA is desktop-only.");
  test.skip(!hasAnalysisFixtureDatabase(), "Populated Analysis QA requires DATABASE_URL.");
  // Both loads run as the same user inside the payload's 300s revalidate
  // window, so the zh-TW render is served from the entry the en-US render
  // filled. That shared entry is the point: if any locale-formatted value
  // creeps back into the payload, the second assertion sees English labels.
  // Seeding per locale would give each load its own cache key and prove nothing.
  const fixture = await seedAnalysisFixture();

  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() =>
      sessionStorage.setItem("asset-tracker:range:analysis-view", "All"),
    );

    // The 18-month fixture spans multiple years, so the axis needs a compact year.
    const oldestDrawdownTick = (locale: string) =>
      new Intl.DateTimeFormat(locale, {
        timeZone: "UTC",
        year: "2-digit",
        month: "numeric",
        day: "numeric",
      }).format(new Date(fixture.snapshotDates[0]));

    await setAnalysisFixtureLocale(page.context(), "en-US");
    const englishRangeResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/analysis/series?range=All") && response.status() === 200,
    );
    await page.goto("/analysis");
    await englishRangeResponse;
    await page.mouse.wheel(0, 1200);
    const englishCard = page
      .locator('[data-slot="card"]')
      .filter({
        has: page.getByRole("heading", { name: "Cash Flow Decomposition", exact: true }),
      })
      .first();
    await expect(
      englishCard.getByRole("heading", { name: "Cash Flow Decomposition", exact: true }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      englishCard.locator("svg").getByText(oldestMonthLabel(fixture.snapshotDates, "en-US"), {
        exact: true,
      }),
    ).toBeVisible();

    const drawdown = page.getByRole("img", { name: /^Drawdown,/ });
    await expect(
      drawdown.locator("svg").getByText(oldestDrawdownTick("en-US"), { exact: true }),
    ).toBeVisible();
    // The first point is at the left edge of the plotting area.
    const grid = drawdown.locator(".recharts-cartesian-grid");
    await grid.scrollIntoViewIfNeeded();
    const plot = await grid.boundingBox();
    if (!plot) throw new Error("Drawdown grid has no bounds");
    await page.mouse.move(plot.x + 2, plot.y + plot.height / 2);
    const firstDay = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(fixture.snapshotDates[0]));
    await expect(drawdown.getByText(firstDay, { exact: true })).toBeVisible();

    await setAnalysisFixtureLocale(page.context(), "zh-TW");
    const chineseRangeResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/analysis/series?range=All") && response.status() === 200,
    );
    await page.reload();
    await chineseRangeResponse;
    await page.mouse.wheel(0, 1200);
    const chineseCard = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByRole("heading", { name: "現金流分解", exact: true }) })
      .first();
    await expect(
      chineseCard.locator("svg").getByText(oldestMonthLabel(fixture.snapshotDates, "zh-TW"), {
        exact: true,
      }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      chineseCard.locator("svg").getByText(oldestMonthLabel(fixture.snapshotDates, "en-US"), {
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page
        .getByRole("img", { name: /^回撤,/ })
        .locator("svg")
        .getByText(oldestDrawdownTick("zh-TW"), { exact: true }),
    ).toBeVisible();
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});

test("history identifies the latest snapshot and pins desktop column headings", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop ledger headings only.");
  test.skip(!hasAnalysisFixtureDatabase(), "Populated History QA requires DATABASE_URL.");
  const fixture = await seedAnalysisFixture();
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.goto("/history");
    await expect(
      page.getByText("Latest snapshot", { exact: true }).filter({ visible: true }),
    ).toBeVisible({
      timeout: 20_000,
    });
    const table = page.getByRole("table");
    const heading = table
      .getByRole("rowgroup")
      .nth(1)
      .getByText("Net Worth / Change", { exact: true });
    await expect(heading).toBeVisible();
    // Each fixture month has one row. Scroll within it without crossing into the next month.
    // The top of a heading that the page is just replacing reads as 0.
    let top = 0;
    await expect
      .poll(async () => (top = await heading.evaluate((el) => el.getBoundingClientRect().top)))
      .toBeGreaterThan(0);
    await table.evaluate((element) => {
      element.scrollTop = 40;
    });
    expect(await table.evaluate((element) => element.scrollTop)).toBe(40);
    expect(await heading.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(
      top,
      0,
    );
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});

test("draws losses on the negative side and totals every account", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Populated Analysis QA is desktop-only.");
  test.skip(!hasAnalysisFixtureDatabase(), "Populated Analysis QA requires DATABASE_URL.");
  const fixture = await seedAnalysisFixture();

  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await setAnalysisFixtureLocale(page.context(), "en-US");
    await page.setViewportSize({ width: 1440, height: 900 });
    // A month, and twelve accounts, with a deposit and a market loss.
    await page.route("**/api/analysis/series?range=All", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      Object.assign(body.data.cashFlowBuckets.at(-1), {
        isEmpty: false,
        contributions: 150_000,
        marketPerformance: -55_160,
        deltaNetWorth: 94_840,
      });
      body.data.attributionItems = Array.from({ length: 12 }, (_, i) => ({
        accountId: `a${i}`,
        accountName: `Account ${i}`,
        category: "BROKERAGE",
        startValue: 0,
        endValue: 50_000,
        totalDelta: 50_000,
        cashContribution: 70_000,
        marketPerformance: -20_000,
      }));
      await route.fulfill({ response, json: body });
    });
    await page.goto("/analysis");
    const allRange = page.waitForResponse("**/api/analysis/series?range=All");
    await page.getByRole("button", { name: "All", exact: true }).click();
    await allRange;
    await page.getByRole("heading", { name: /^Movement/ }).scrollIntoViewIfNeeded();

    const bars = async (title: string) => {
      const card = page
        .locator('[data-slot="card"]')
        .filter({ has: page.getByRole("heading", { name: title, exact: true }) })
        .last();
      const last = (series: number) =>
        card.locator(".recharts-bar").nth(series).locator("path").last().boundingBox();
      const [deposit, loss] = [await last(0), await last(1)];
      if (!deposit || !loss) throw new Error(`${title} has no bars`);
      return { deposit, loss };
    };

    // Both bars start at zero: the deposit goes up from it, the loss down.
    await expect(async () => {
      const { deposit, loss } = await bars("Cash Flow Decomposition");
      expect(Math.abs(loss.y - (deposit.y + deposit.height))).toBeLessThan(1.5);
      expect(loss.height / deposit.height).toBeCloseTo(55_160 / 150_000, 1);
    }).toPass({ timeout: 10_000 });

    // Both free ends are rounded.
    const corners = (title: string, series: number) =>
      page
        .locator('[data-slot="card"]')
        .filter({ has: page.getByRole("heading", { name: title, exact: true }) })
        .last()
        .locator(".recharts-bar")
        .nth(series)
        .locator("path")
        .last();
    for (const series of [0, 1]) {
      await expect(corners("Cash Flow Decomposition", series)).toHaveAttribute("d", /A/);
    }

    await page.getByText("Performance Attribution").scrollIntoViewIfNeeded();
    for (const series of [0, 1]) {
      await expect(corners("Performance Attribution", series)).toHaveAttribute("d", /A/);
    }
    await expect(async () => {
      const { deposit, loss } = await bars("Performance Attribution");
      expect(Math.abs(loss.x + loss.width - deposit.x)).toBeLessThan(1.5);
    }).toPass({ timeout: 10_000 });
    // The largest account is on top and the combined row at the bottom.
    const first = await page.getByText("Account 0", { exact: true }).boundingBox();
    const tenth = await page.getByText("Account 9", { exact: true }).boundingBox();
    const others = await page.getByText("2 others", { exact: true }).boundingBox();
    expect(first!.y).toBeLessThan(tenth!.y);
    expect(tenth!.y).toBeLessThan(others!.y);
    await expect(page.getByText("+$600,000", { exact: true })).toBeVisible();
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
