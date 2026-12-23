import { expect, test, type Route } from "@playwright/test";

// The upload is always answered here: a real import would replace the shared
// e2e user's data.
const cases: { name: string; answer: (route: Route) => Promise<void>; text: RegExp }[] = [
  {
    name: "a platform 413 names the size limit",
    answer: (route) =>
      route.fulfill({
        status: 413,
        contentType: "text/plain",
        body: "Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE",
      }),
    text: /too large.*16 MB/i,
  },
  {
    name: "the app's own 413 names the size limit",
    answer: (route) =>
      route.fulfill({ status: 413, json: { error: { message: "Import backup is too large" } } }),
    text: /too large.*16 MB/i,
  },
  {
    name: "an HTML gateway error",
    answer: (route) =>
      route.fulfill({
        status: 502,
        contentType: "text/html",
        body: "<html><body><h1>502 Bad Gateway</h1></body></html>",
      }),
    text: /^Failed to import data$/,
  },
  {
    name: "a dropped connection",
    answer: (route) => route.abort("timedout"),
    text: /^Failed to import data$/,
  },
  {
    name: "a reason from the app",
    answer: (route) =>
      route.fulfill({
        status: 400,
        json: { error: { message: "Import backup must be valid JSON" } },
      }),
    text: /^Import backup must be valid JSON$/,
  },
];

test("a failed import explains itself in plain words", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop-only form flow");

  let answer = cases[0].answer;
  await page.route("**/api/settings/data", (route) => answer(route));
  await page.goto("/settings");
  const backup = page.getByRole("region", { name: "Backup & restore" });

  for (const item of cases) {
    await test.step(item.name, async () => {
      answer = item.answer;
      await backup.locator('input[type="file"]').setInputFiles({
        name: "backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({ accounts: [] })),
      });
      await page.locator("#replace-confirmation").fill("REPLACE");
      await page.getByRole("button", { name: "Replace all data" }).click();

      const dialog = page.getByRole("dialog", { name: "Import Failed" });
      await expect(dialog.getByText(item.text)).toBeVisible();
      await dialog.getByRole("button", { name: "Close" }).first().click();
      await expect(dialog).toHaveCount(0);
    });
  }
});
