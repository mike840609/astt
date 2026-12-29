import { expect, test } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

test("the activity calendar ends today and older months stay reachable", async ({
  page,
  isMobile,
}) => {
  test.skip(!hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture(
    `e2e-activity-${isMobile ? "mobile" : "desktop"}@preview.local`,
  );
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Tall enough that only the sideways position decides what is in view.
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 1800 });
    await page.goto("/history");

    const grid = page.getByRole("grid", { name: /net worth activity/ });
    const day = (date: string) => grid.locator(`[data-date="${date}"]`);
    const earlier = page.getByRole("button", { name: "Show earlier weeks" });
    const later = page.getByRole("button", { name: "Show later weeks" });
    const oldest = fixture.snapshotDates[0];
    const latest = fixture.snapshotDates.at(-1)!;

    await expect(
      page.getByText("Last 12 months", { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await expect(day(latest)).toBeInViewport();
    await expect(day(oldest)).toHaveCount(0);
    await expect(later).toBeDisabled();

    if (!isMobile) {
      // Moving the tooltip should not leave stale labels or break keyboard dismissal.
      const tooltip = page.getByRole("tooltip");
      for (const date of fixture.snapshotDates.slice(-2)) {
        await day(date).hover();
        const label = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
        await expect(tooltip).toContainText(label.format(new Date(date)));
      }
      await day(latest).press("Escape");
      await expect(tooltip).toBeHidden();
    }

    // On a phone the first presses scroll through the current twelve months.
    await expect(async () => {
      if (!(await day(oldest).count())) await earlier.click();
      await expect(day(oldest)).toHaveCount(1, { timeout: 300 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByText("Last 12 months", { exact: true })).toHaveCount(0);
    await expect(day(latest)).toHaveCount(0);

    // The oldest reading comes into view on the way to the start, where there is nothing earlier.
    let seen = false;
    await expect(async () => {
      seen ||= await day(oldest).evaluate((cell) => {
        const box = cell.getBoundingClientRect();
        const view = cell.closest(".overflow-x-auto")!.getBoundingClientRect();
        return box.left >= view.left && box.right <= view.right;
      });
      if (await earlier.isEnabled()) await earlier.click();
      await expect(earlier).toBeDisabled({ timeout: 300 });
    }).toPass({ timeout: 20_000 });
    expect(seen).toBe(true);

    await expect(async () => {
      if (await later.isEnabled()) await later.click();
      await expect(later).toBeDisabled({ timeout: 300 });
    }).toPass({ timeout: 20_000 });
    await expect(
      page.getByText("Last 12 months", { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await expect(day(latest)).toBeInViewport();

    // Turning the phone or folding the sidebar must not jump back a year.
    const { width, height } = page.viewportSize()!;
    await page.setViewportSize({ width: width - 40, height });
    await expect(earlier).toBeEnabled();
    await page.waitForTimeout(300);
    await expect(day(latest)).toBeInViewport();
    await expect(later).toBeDisabled();
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
