import { expect, test, type Page } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

/** Controls in <main> that a finger can miss: how far from its center a tap still lands. */
function smallTargets(page: Page) {
  return page.evaluate(() => {
    const small: string[] = [];
    const controls = document.querySelectorAll<HTMLInputElement>(
      "main button, main a[href], main input, main select, main [role=button]",
    );
    for (const control of controls) {
      if (control.disabled || !control.getClientRects().length) continue;
      control.scrollIntoView({ block: "center", inline: "center" });
      const box = control.getBoundingClientRect();
      // Visually hidden (1 px) controls and links inside a sentence are exempt.
      if (box.width < 2 || getComputedStyle(control).display === "inline") continue;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const hits = (dx: number, dy: number) => {
        const target = document.elementFromPoint(x + dx, y + dy);
        return !!target && control.contains(target);
      };
      if (!hits(0, 0)) continue;
      // 21 px each way: 44 px less the rounding of the box edges.
      if (!(hits(-21, 0) && hits(21, 0) && hits(0, -21) && hits(0, 21))) {
        const name = control.getAttribute("aria-label") || control.innerText || control.type;
        small.push(`${name.replace(/\s+/g, " ")} ${box.width.toFixed()}x${box.height.toFixed()}`);
      }
    }
    return small;
  });
}

test("controls on phones are at least 44 px and do not overlap", async ({ page }, info) => {
  test.skip(info.project.name !== "Mobile Chrome" || !hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture("e2e-touch-targets@preview.local");
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.setViewportSize({ width: 390, height: 844 });
    const { data } = await (await page.request.get("/api/accounts")).json();
    const accounts: { id: string; category: string }[] = Array.isArray(data) ? data : data.accounts;
    const accountPath = (category: string) =>
      `/accounts/${accounts.find((account) => account.category === category)!.id}`;
    const brokerage = accountPath("BROKERAGE");
    for (const symbol of ["AAPL", "MSFT"]) {
      const added = await page.request.post(`/api${brokerage}/holdings`, {
        data: { symbol, name: symbol, quantity: 1, assetType: "STOCK", currency: "USD" },
      });
      expect(added.ok(), await added.text()).toBe(true);
    }

    for (const [path, ready] of [
      ["/", "1M"],
      [brokerage, "Record cash"],
      [accountPath("BANK"), "Record cash"],
      ["/analysis", "YTD"],
      ["/history", "1M"],
      ["/goals?tab=projections", "Nominal"],
      ["/goals?tab=goals", "New Goal"],
    ]) {
      await page.goto(path);
      await expect(page.getByRole("button", { name: ready }).first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect.soft(await smallTargets(page), path).toEqual([]);
    }
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
