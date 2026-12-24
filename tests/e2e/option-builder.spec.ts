import { expect, test, type Page } from "@playwright/test";

const EXPIRATIONS = ["2027-01-15", "2027-02-19", "2027-03-19"];
const contracts = (strikes: number[]) =>
  strikes.map((strike) => ({
    contractSymbol: `X${strike}`,
    strike,
    lastPrice: 5,
    bid: 4.9,
    ask: 5.1,
  }));
const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

async function openBuilder(page: Page, underlyingPrice: number | null) {
  const block = (strikes: number[]) => ({
    calls: contracts(strikes),
    puts: contracts(strikes.map((s) => s + 1)),
  });
  await page.route("**/api/options/chain*", (route) =>
    route.fulfill({
      json: {
        data: {
          underlying: "AAPL",
          underlyingPrice,
          expirations: EXPIRATIONS,
          chains: {
            [EXPIRATIONS[0]]: block(range(100, 500, 10)),
            [EXPIRATIONS[1]]: block(range(100, 500, 50)),
            [EXPIRATIONS[2]]: block(range(100, 500, 5)),
          },
        },
      },
    }),
  );
  await page.goto("/accounts?quick=holding");
  const dialog = page.getByRole("dialog", { name: /Search Ticker|Add Option Contract/ });
  await dialog.getByText("Option", { exact: true }).click();
  await dialog.getByLabel("Underlying Symbol").fill("AAPL");
  await dialog.getByRole("button", { name: "Load", exact: true }).click();
  return dialog;
}

async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByRole("dialog").getByLabel(label).click();
  await page.getByRole("option", { name: option }).click();
}

test("the strike starts at the current price and follows the expiration", async ({ page }) => {
  const dialog = await openBuilder(page, 334);
  const strike = dialog.getByLabel("Strike", { exact: true });
  await expect(strike).toContainText("$330");
  // Puts have their own strikes: 331 is the closest to 334.
  await dialog.getByRole("tab", { name: "Put" }).click();
  await expect(strike).toContainText("$331");
  await dialog.getByRole("tab", { name: "Call" }).click();
  await expect(strike).toContainText("$330");

  // 330 is not in the second expiration; 350 is the closest to the price.
  await choose(page, "Expiration", "Feb 19, 2027");
  await expect(strike).toContainText("$350");
  // Every strike that exists is kept.
  await choose(page, "Expiration", "Mar 19, 2027");
  await expect(strike).toContainText("$350");

  // A strike the user chose is what the next expiration must be close to.
  await choose(page, "Strike", /^\$210/);
  await choose(page, "Expiration", "Feb 19, 2027");
  await expect(strike).toContainText("$200");
});

test("an unknown price starts in the middle of the chain", async ({ page }) => {
  const dialog = await openBuilder(page, null);
  await expect(dialog.getByLabel("Strike", { exact: true })).toContainText("$300");
});

test("going back from the account step keeps the option", async ({ page }) => {
  const dialog = await openBuilder(page, 334);
  await choose(page, "Expiration", "Mar 19, 2027");
  await dialog.getByRole("tab", { name: "Put" }).click();
  await choose(page, "Strike", /^\$301/);
  await dialog.getByLabel("Number of Contracts").fill("3");
  await dialog.getByLabel("Buy unit price").fill("4.25");
  await dialog.getByRole("button", { name: "Next" }).click();

  const account = page.getByRole("dialog", { name: "Select Account" });
  await expect(account.getByText("AAPL270319P00301000").filter({ visible: true })).toBeVisible();
  await expect(account.getByLabel("Number of Contracts")).not.toBeVisible();
  await account.getByRole("button", { name: "Back" }).click();

  await expect(dialog.getByLabel("Underlying Symbol")).toHaveValue("AAPL");
  await expect(dialog.getByLabel("Expiration")).toContainText("Mar 19, 2027");
  await expect(dialog.getByRole("tab", { name: "Put" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByLabel("Strike", { exact: true })).toContainText("$301");
  await expect(dialog.getByLabel("Number of Contracts")).toHaveValue("3");
  await expect(dialog.getByLabel("Buy unit price")).toHaveValue("4.25");
});
