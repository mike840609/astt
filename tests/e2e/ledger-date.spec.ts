import { expect, test } from "@playwright/test";
import { openRowMenu } from "./row-menu";

for (const timezoneId of ["Asia/Taipei", "UTC", "America/New_York", "America/Los_Angeles"]) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });
    test("generated investment dates retain their calendar day", async ({ page, request }) => {
      const response = await request.post("/api/accounts", {
        data: {
          name: `E2E ledger ${Date.now()}`,
          type: "ASSET",
          category: "BROKERAGE",
          currency: "USD",
          cashBalance: 1000,
        },
      });
      expect(response.status()).toBe(201);
      const account = (await response.json()).data;
      const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      try {
        const rule = await request.post(`/api/accounts/${account.id}/recurring-investments`, {
          data: {
            symbol: "AAPL",
            name: "Apple",
            assetType: "STOCK",
            holdingCurrency: "USD",
            amount: 100,
            frequency: "WEEKLY",
            startDate: day,
          },
        });
        expect(rule.status()).toBe(201);
        await expect
          .poll(async () => {
            const ledger = await request.get(`/api/accounts/${account.id}/transactions`);
            return (await ledger.json()).data.transactions.find(
              (tx: { isCash: boolean }) => !tx.isCash,
            )?.occurrenceDate;
          })
          .toBe(`${day}T00:00:00.000Z`);
        await page.goto(`/accounts/${account.id}`);
        const history = page
          .locator('[data-slot="card"]')
          .filter({ has: page.getByText("Transaction History", { exact: true }) });
        await openRowMenu(history.getByRole("button", { name: /^Transaction actions for AAPL, / }));
        await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Edit Transaction" });
        await expect(dialog.getByLabel("Date", { exact: true })).toBeDisabled();
        await expect(dialog.getByLabel("Date", { exact: true })).toHaveValue(`${day}T00:00`);
        await dialog.getByLabel("Note", { exact: true }).fill("date preserved");
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await expect(dialog).not.toBeVisible();
        const ledger = (
          await (await request.get(`/api/accounts/${account.id}/transactions`)).json()
        ).data;
        expect(
          ledger.transactions.find((tx: { isCash: boolean }) => !tx.isCash)?.occurrenceDate,
        ).toBe(`${day}T00:00:00.000Z`);
      } finally {
        await request.delete(`/api/accounts/${account.id}`);
      }
    });
  });
}

test("changing the day of a deposit moves it in the ledger, not when it was entered", async ({
  page,
  request,
}) => {
  const response = await request.post("/api/accounts", {
    data: { name: `E2E deposit ${Date.now()}`, type: "ASSET", category: "BANK", currency: "USD" },
  });
  const { id } = (await response.json()).data;
  const row = async () =>
    (await (await request.get(`/api/accounts/${id}/transactions`)).json()).data.transactions[0];
  try {
    const deposit = await request.post(`/api/accounts/${id}/cash-transactions`, {
      data: { type: "DEPOSIT", amount: 100 },
    });
    expect(deposit.status()).toBe(201);
    const { createdAt } = await row();

    await page.goto(`/accounts/${id}`);
    await openRowMenu(page.getByRole("button", { name: /^Transaction actions for / }));
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Edit Transaction" });
    // One date to change, and it is the day.
    await expect(dialog.getByLabel("Date", { exact: true })).toHaveCount(0);
    await dialog.getByLabel("Occurred on").fill("2026-02-03");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();

    expect(await row()).toMatchObject({ createdAt, occurrenceDate: "2026-02-03T00:00:00.000Z" });
    await expect(page.getByText(/^(Tue.*)?(Feb 3|February 3)/)).toBeVisible();
  } finally {
    await request.delete(`/api/accounts/${id}`);
  }
});
