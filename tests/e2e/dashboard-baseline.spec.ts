import { expect, test } from "@playwright/test";
import pg from "pg";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
  setAnalysisFixtureLocale,
} from "./analysis-fixture";

const day = (daysAgo: number) => new Date(Date.now() + 8 * 3_600_000 - daysAgo * 86_400_000);
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

const usd = (amount: number) =>
  (amount > 0 ? "+" : "") +
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);

test("the hero, the period changes and both trend charts agree on the change", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "The desktop dashboard shows every card.");
  test.skip(!hasAnalysisFixtureDatabase(), "Seeding snapshots requires DATABASE_URL.");
  const fixture = await seedAnalysisFixture("e2e-dashboard-baseline@preview.local");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

  try {
    // Make last Sunday's snapshot the latest: it is the baseline of the hero and "This week".
    const sunday = isoDay(day(day(0).getUTCDay() || 7));
    await pool.query(`DELETE FROM "NetWorthSnapshot" WHERE "userId" = $1 AND "date" >= $2::date`, [
      fixture.userId,
      sunday,
    ]);
    // Its stored total is off by 9,000, as after exchange rates moved: only the
    // breakdown, revalued at today's rates, may count.
    await pool.query(
      `INSERT INTO "NetWorthSnapshot"
         ("id", "userId", "date", "totalAssets", "totalLiabilities", "netWorth", "baseCurrency", "breakdown", "createdAt")
       SELECT "id" || '-sunday', "userId", $2::date, "totalAssets", "totalLiabilities", "netWorth" + 9000, "baseCurrency", "breakdown", $2::date
       FROM "NetWorthSnapshot" s WHERE "userId" = $1 ORDER BY s."date" DESC LIMIT 1`,
      [fixture.userId, sunday],
    );
    const { rows } = await pool.query<{ date: string; total: number }>(
      `SELECT to_char(s."date", 'YYYY-MM-DD') AS date,
              sum((e.value->>'value')::float8 * CASE a."type" WHEN 'LIABILITY' THEN -1 ELSE 1 END) AS total
       FROM "NetWorthSnapshot" s, jsonb_each(s."breakdown"::jsonb) e
       JOIN "Account" a ON a."id" = e.key
       WHERE s."userId" = $1 GROUP BY s."date" ORDER BY s."date"`,
      [fixture.userId],
    );
    const live = await pool.query<{ total: number }>(
      `SELECT sum("cashBalance"::float8 * CASE "type" WHEN 'LIABILITY' THEN -1 ELSE 1 END) AS total
       FROM "Account" WHERE "userId" = $1`,
      [fixture.userId],
    );
    const tracked = live.rows[0].total;

    await authenticateAnalysisFixture(page.context(), fixture);
    await setAnalysisFixtureLocale(page.context(), "en-US");
    const created = await page.request.post("/api/accounts", {
      data: {
        name: "E2E Analysis QA opened today",
        type: "ASSET",
        category: "BANK",
        currency: "USD",
        cashBalance: 50_000,
      },
    });
    expect(created.status()).toBe(201);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const changes = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByTestId("periods-trigger") });
    const row = (label: string) =>
      changes
        .locator("dl > div")
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator("[title]");

    // The same baseline: the account opened today is no gain in either card.
    const sinceSunday = usd(tracked - rows.at(-1)!.total);
    await expect(row("This week")).toHaveAttribute("title", sinceSunday);
    await expect(page.getByTestId("net-worth-card").filter({ visible: true })).toContainText(
      sinceSunday,
    );

    // An older baseline: the plain difference, in the row and in the chart.
    const now = day(0);
    const yearAgo = isoDay(
      new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate())),
    );
    const opening = rows.findLast(({ date }) => date <= yearAgo)!.total;
    const pastYear = usd(tracked + 50_000 - opening);
    await expect(row("Past year")).toHaveAttribute("title", pastYear);
    const trend = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByText("Net Worth Trend", { exact: true }) })
      .last();
    await trend.getByRole("button", { name: "1Y", exact: true }).click();
    await expect(trend.getByLabel(`Net worth change: ${pastYear}`)).toBeVisible();

    // "All" starts at the first snapshot on both pages, with the same value.
    // The dashboard ends at the live balance, History at its latest snapshot.
    const change = (end: number) => `Net worth change: ${usd(end - rows[0].total)}`;
    await trend.getByRole("button", { name: "All", exact: true }).click();
    await expect(trend.getByLabel(change(tracked + 50_000))).toBeVisible();
    await page.goto("/history");
    await page.getByRole("button", { name: "All", exact: true }).first().click();
    await expect(
      page.getByLabel(change(rows.at(-1)!.total)).filter({ visible: true }),
    ).toBeVisible();
  } finally {
    await pool.end();
    await cleanupAnalysisFixture(fixture);
  }
});
