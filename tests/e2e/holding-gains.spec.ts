import { expect, test } from "@playwright/test";
import pg from "pg";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

// Invented symbols. The prices equal the offline Yahoo stub's, which the
// server may write over these rows when it has the stub enabled.
const SYMBOLS = ["E2EKNOWN", "E2EPART", "E2ENONE"];

test("holdings show cost, gain and daily change", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium" || !hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture("e2e-holding-gains@preview.local");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await pool.query(
      `INSERT INTO "PriceCache" (symbol, price, currency, "previousClose", "updatedAt")
       SELECT unnest($1::text[]), 200, 'USD', 196, now()
       ON CONFLICT (symbol) DO UPDATE SET price = 200, "previousClose" = 196, "updatedAt" = now()`,
      [SYMBOLS],
    );
    await authenticateAnalysisFixture(page.context(), fixture);
    const { data } = await (await page.request.get("/api/accounts")).json();
    const accounts: { id: string; category: string }[] = Array.isArray(data) ? data : data.accounts;
    const id = accounts.find((account) => account.category === "BROKERAGE")!.id;
    const buy = async (symbol: string, quantity: number, unitPrice?: number) => {
      const response = await page.request.post(`/api/accounts/${id}/holdings`, {
        data: { symbol, name: symbol, assetType: "STOCK", currency: "USD", quantity, unitPrice },
      });
      expect(response.status()).toBe(201);
    };
    await buy("E2EKNOWN", 10, 250);
    await buy("E2EPART", 6);
    await buy("E2EPART", 4, 160);
    await buy("E2ENONE", 3);

    await page.goto(`/accounts/${id}`);
    const row = (symbol: string) => page.getByRole("row").filter({ hasText: symbol });
    await expect(row("E2EKNOWN")).toContainText("Avg $250.00");
    await expect(row("E2EKNOWN")).toContainText("-$500");
    await expect(row("E2EKNOWN")).toContainText("-20.00%");
    await expect(row("E2EKNOWN")).toContainText("+2.04%");
    // Only the 4 shares with a price count: (200 - 160) x 4.
    await expect(row("E2EPART")).toContainText("+$160");
    await expect(row("E2EPART")).toContainText("+25.00%");
    await expect(row("E2EPART")).toContainText("4 of 10 with known cost");
    await expect(row("E2ENONE")).toContainText("Avg —");
    await expect(row("E2ENONE")).not.toContainText("0.00%");

    await page.setViewportSize({ width: 390, height: 844 });
    const gain = page.getByText("-$500 (-20.00%)");
    await expect(gain).toBeVisible();
    expect((await gain.boundingBox())!.height, "gain stays on one line").toBeLessThan(20);

    await page.getByRole("button", { name: "Hide values" }).click();
    await expect(gain).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("Avg $250.00");
  } finally {
    await pool.query(`DELETE FROM "PriceCache" WHERE symbol = ANY($1)`, [SYMBOLS]);
    await pool.end();
    await cleanupAnalysisFixture(fixture);
  }
});
