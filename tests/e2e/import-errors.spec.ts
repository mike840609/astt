import { expect, test, type Route } from "@playwright/test";
import { gzipSync, gunzipSync } from "node:zlib";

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

test("legacy gzip backups can be previewed and uploaded without changing their data", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop-only form flow");

  const data = {
    version: "1.5",
    accounts: [{ name: "台灣證券 🚀", holdings: [] }],
    calendarEntries: [{ title: "Legacy" }],
  };
  const compressed = gzipSync(JSON.stringify(data));
  const uploaded: unknown[] = [];
  await page.route("**/api/settings/data", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const body = request.postDataBuffer();
    expect(body).not.toBeNull();
    expect(request.headers()["content-type"]).toBe("application/gzip");
    uploaded.push(JSON.parse(gunzipSync(body!).toString("utf8")));
    // Never replace the shared test user's data.
    await route.fulfill({ status: 400, json: { error: { message: "Test upload intercepted" } } });
  });
  await page.goto("/settings");
  const input = page
    .getByRole("region", { name: "Backup & restore" })
    .locator('input[type="file"]');
  for (const [index, name] of ["legacy.json", "backup.json.gz"].entries()) {
    await input.setInputFiles({
      name,
      mimeType: index === 0 ? "application/json" : "application/gzip",
      buffer: compressed,
    });
    const preview = page.getByRole("dialog", { name: "Replace current data?" });
    await expect(preview.getByText(name, { exact: true })).toBeVisible();
    expect(uploaded).toHaveLength(index);
    await expect(preview.getByRole("button", { name: "Replace all data" })).toBeDisabled();
    await page.locator("#replace-confirmation").fill("REPLACE");
    await preview.getByRole("button", { name: "Replace all data" }).click();
    const error = page.getByRole("dialog", { name: "Import Failed" });
    await expect(error.getByText("Test upload intercepted")).toBeVisible();
    expect(uploaded).toHaveLength(index + 1);
    expect(uploaded[index]).toEqual(data);
    await error.getByRole("button", { name: "Close" }).first().click();
    await expect(error).toHaveCount(0);
  }
});
