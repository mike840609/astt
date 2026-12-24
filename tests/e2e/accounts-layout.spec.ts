import { expect, test, type Locator, type Page } from "@playwright/test";

const LONG_BALANCE = 123_456_789_012.34;
const USUAL_BALANCE = 12_345_678.9;
const ids: string[] = [];

test.beforeAll(async ({ request }, info) => {
  for (const [name, category, currency] of [
    ["E2E layout account with quite a long name", "BROKERAGE", "TWD"],
    ["E2E layout foreign", "CRYPTO_WALLET", "USD"],
  ]) {
    const response = await request.post("/api/accounts", {
      data: {
        name: `${name} ${info.workerIndex}`,
        type: "ASSET",
        category,
        currency,
        cashBalance: info.project.name === "chromium" ? USUAL_BALANCE : LONG_BALANCE,
      },
    });
    expect(response.status()).toBe(201);
    ids.push((await response.json()).data.id);
  }
});
test.afterAll(async ({ request }) => {
  await request.delete("/api/accounts", { data: { ids } });
});

/** How far an element sticks out of the screen or of a box that cuts it off. */
const cutOff = (locator: Locator) =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    let right = document.documentElement.clientWidth;
    let left = 0;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const overflow = getComputedStyle(p).overflowX;
      if (overflow === "visible") continue;
      const clip = p.getBoundingClientRect();
      right = Math.min(right, clip.right);
      left = Math.max(left, clip.left);
    }
    return Math.round(Math.max(box.right - right, left - box.left, 0));
  });

async function useView(page: Page, locale: string, collapsed: boolean) {
  const url = new URL(test.info().project.use.baseURL!).origin;
  await page.context().addCookies([
    { name: "NEXT_LOCALE", value: locale, url },
    { name: "asset-tracker:sidebar-collapsed", value: collapsed ? "1" : "0", url },
  ]);
  await page.addInitScript(
    (value) => localStorage.setItem("asset-tracker:v1:sidebar-collapsed", value),
    collapsed ? "1" : "0",
  );
}

for (const locale of ["en-US", "zh-TW", "zh-CN"]) {
  for (const collapsed of [false, true]) {
    test(`nothing is cut off in ${locale}, sidebar ${collapsed ? "collapsed" : "expanded"}`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== "chromium");
      await useView(page, locale, collapsed);
      await page.goto("/accounts");
      const actions = page.locator("[data-slot=accounts-header] button");
      const menus = page.locator(
        "[data-slot=accounts-table] td button, [data-slot=account-row] button",
      );
      await expect(actions.first()).toBeVisible({ timeout: 20_000 });
      for (const width of [768, 820, 912, 1024, 1180, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        const visible = (l: Locator) => l.filter({ visible: true });
        await expect(visible(actions)).toHaveCount(3);
        await expect(visible(menus).first()).toBeAttached();
        for (const target of [
          ...(await visible(actions).all()),
          ...(await visible(menus).all()),
          ...(await visible(page.locator("[data-slot=accounts-table] th")).all()),
        ]) {
          expect(await cutOff(target), `${await target.innerText()} at ${width}px`).toBe(0);
        }
      }
    });
  }
}

test("the row menu never covers the balance on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "Mobile Chrome");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/accounts");
  const rows = page.locator("[data-slot=account-row]").filter({ visible: true });
  await expect(rows.filter({ hasText: "E2E layout account" }).first()).toBeVisible({
    timeout: 20_000,
  });
  for (const row of await rows.all()) {
    const menu = (await row.getByRole("button").boundingBox())!;
    expect(menu.width).toBeGreaterThanOrEqual(44);
    expect(menu.height).toBeGreaterThanOrEqual(44);
    expect(menu.x + menu.width).toBeLessThanOrEqual(390);
    for (const text of await row.locator("a p").all()) {
      const box = (await text.boundingBox())!;
      expect(box.x + box.width, await text.innerText()).toBeLessThanOrEqual(menu.x);
    }
  }
});
