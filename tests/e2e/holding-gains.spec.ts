import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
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
// Written straight to the database, so nothing replaces its price.
const WIDE = "E2EWIDE";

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
    const wideId = randomUUID();
    await pool.query(
      `INSERT INTO "PriceCache" (symbol, price, currency, "previousClose", "updatedAt")
       VALUES ($1, 2912345.67, 'USD', 2900000, now())
       ON CONFLICT (symbol) DO UPDATE SET price = EXCLUDED.price, "updatedAt" = now()`,
      [WIDE],
    );
    await pool.query(
      `INSERT INTO "Holding" (id, "accountId", symbol, name, quantity, currency, "assetType", "updatedAt")
       VALUES ($1, $2, $3, 'A holding with a long name and wide numbers', 123.12345678, 'USD', 'CRYPTO', now())`,
      [wideId, id, WIDE],
    );
    await pool.query(
      `INSERT INTO "HoldingTransaction" (id, "holdingId", type, quantity, "unitPrice")
       VALUES ($1, $2, 'BUY', 123.12345678, 1912345.67)`,
      [randomUUID(), wideId],
    );
    // These requests also clear the cached account that lacks the row above.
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

    // Texts must not cover each other, whether the table or the compact rows show.
    const overlaps = () =>
      page.locator("main").evaluate((main) => {
        const rows = [...main.querySelectorAll("tbody tr, .relative.z-10")];
        return rows.flatMap((row) => {
          const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
          const boxes: { text: string; box: DOMRect }[] = [];
          while (walker.nextNode()) {
            const text = walker.currentNode.textContent!.trim();
            const parent = walker.currentNode.parentElement!;
            if (!text || parent.closest(".sr-only")) continue;
            const range = document.createRange();
            range.selectNodeContents(walker.currentNode);
            const box = range.getBoundingClientRect();
            if (!box.width) continue;
            // A truncated text ends where its own box ends.
            const clip = parent.closest(".truncate")?.getBoundingClientRect();
            const right = clip ? Math.min(box.right, clip.right) : box.right;
            boxes.push({ text, box: new DOMRect(box.x, box.y, right - box.x, box.height) });
          }
          return boxes.flatMap((a, i) =>
            boxes
              .slice(i + 1)
              .filter(
                (b) =>
                  Math.min(a.box.right, b.box.right) - Math.max(a.box.x, b.box.x) > 1 &&
                  Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.y, b.box.y) > 3,
              )
              .map((b) => `${a.text} / ${b.text}`),
          );
        });
      });
    for (const width of [1280, 1024, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.getByText(WIDE).filter({ visible: true }).first()).toBeVisible();
      expect(await overlaps(), `texts overlap at ${width} px`).toEqual([]);
    }

    const gain = page.getByText("-$500 (-20.00%)");
    await expect(gain).toBeVisible();
    expect((await gain.boundingBox())!.height, "gain stays on one line").toBeLessThan(20);

    await page.getByRole("button", { name: "Hide values" }).click();
    await expect(gain).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("Avg $250.00");
  } finally {
    await pool.query(`DELETE FROM "PriceCache" WHERE symbol = ANY($1)`, [[...SYMBOLS, WIDE]]);
    await pool.end();
    await cleanupAnalysisFixture(fixture);
  }
});
