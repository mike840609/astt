import { expect, test } from "@playwright/test";

/** The 1st of this month last year in Taiwan: 13 monthly periods are due by now. */
function yearAgo() {
  const taipei = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return `${taipei.getUTCFullYear() - 1}-${String(taipei.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

test("a recurring rule that starts in the past asks before it posts", async ({ page, request }) => {
  const response = await request.post("/api/accounts", {
    data: {
      name: `E2E backfill ${Date.now()}`,
      type: "ASSET",
      category: "BROKERAGE",
      currency: "TWD",
      cashBalance: 100_000,
    },
  });
  expect(response.status()).toBe(201);
  const account = (await response.json()).data;
  const ledger = async () =>
    (await (await request.get(`/api/accounts/${account.id}/transactions`)).json()).data
      .transactions as { note?: string | null }[];
  const rules = async (kind: string) =>
    (await (await request.get(`/api/accounts/${account.id}/${kind}`)).json()).data.rules;

  try {
    await page.goto(`/accounts/${account.id}`);
    const cash = page.getByRole("region", { name: "Cash", exact: true });
    const dialog = page.getByRole("dialog");
    const post = dialog.getByRole("radio", { name: /^Post 13 entries now/ });
    const next = dialog.getByRole("radio", { name: /^Start with the next period/ });
    const fill = async (note: string) => {
      await cash.getByRole("button", { name: "Add", exact: true }).click();
      await dialog.getByLabel("Amount", { exact: true }).fill("10000");
      await expect(dialog.getByRole("radio")).toHaveCount(0);
      // While a year is typed, the input reports years like 0202.
      await dialog.getByLabel("Start date").fill("0202-01-01");
      await expect(dialog.getByLabel("Start date")).toHaveValue("0202-01-01");
      await expect(dialog.getByRole("radio")).toHaveCount(0);
      await dialog.getByLabel("Start date").fill(yearAgo());
      await dialog.getByLabel("Note", { exact: true }).fill(note);
      await expect(post).toBeChecked();
      await expect(dialog.getByText("NT$130,000 in total")).toBeVisible();
    };

    await fill("skipped");
    await next.check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    const [rule] = await rules("recurring-cash-transactions");
    expect(rule.startDate).toBe(yearAgo());
    expect(rule.nextRunDate.endsWith("-01")).toBe(true);
    expect(rule.nextRunDate > yearAgo()).toBe(true);

    // The choice starts over with the default for the next rule.
    await fill("posted");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect
      .poll(async () => (await ledger()).filter((tx) => tx.note === "posted").length)
      .toBe(13);
    // On the 1st the skipped rule's period is due today, so it posts once.
    expect((await ledger()).filter((tx) => tx.note === "skipped").length).toBeLessThanOrEqual(1);

    // Investments buy at today's price, so they do not post the past by default.
    const investments = page.getByRole("region", { name: "Investments", exact: true });
    await investments.getByRole("button", { name: "Add", exact: true }).click();
    await dialog.getByLabel("Start date").fill(yearAgo());
    await expect(next).toBeChecked();
    await expect(post).not.toBeChecked();
    await expect(dialog.getByText("All bought at today's price")).toBeVisible();
  } finally {
    await request.delete(`/api/accounts/${account.id}`);
  }
});
