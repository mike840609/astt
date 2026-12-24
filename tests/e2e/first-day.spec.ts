import { expect, test } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

test("with an account but no snapshot, projections work and history says when it starts", async ({
  page,
}, info) => {
  test.skip(!hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture(
    `e2e-first-day-${info.project.name.replaceAll(" ", "-").toLowerCase()}@preview.local`,
    0,
  );
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.goto("/projections");
    // 671,200 in assets minus 47,200 in debts, straight from the seeded accounts.
    await expect(page.getByText("from $624K today").filter({ visible: true })).toBeVisible();
    await expect(page.locator(".recharts-area-curve")).toBeVisible();

    await page.goto("/history");
    // While the page streams in, a hidden copy of the text can be there too.
    await expect(
      page.getByText(/made automatically at 05:30 Taiwan time/).filter({ visible: true }),
    ).toBeVisible();
    await expect(page.getByText(/create the first snapshot/i)).toHaveCount(0);
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
