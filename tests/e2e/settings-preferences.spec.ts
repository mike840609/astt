import { test, expect } from "@playwright/test";

test("appearance applies independently of pending currency and language settings", async ({
  page,
}) => {
  await page.goto("/settings");
  const appearance = page.getByRole("region", { name: "Appearance & display" });
  const preferences = page.getByRole("region", { name: "Currency & language" });
  const save = preferences.getByRole("button", { name: "Save changes" });
  await expect(appearance).toContainText("Applies immediately");
  await expect(appearance.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  for (const name of ["Dark", "Ocean", "Compact"]) {
    const button = appearance.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(save).toBeDisabled();
  }
  await page.reload();
  await expect(appearance.getByRole("button", { name: "Compact" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.locator("#language-select").filter({ visible: true }).click();
  await page.getByRole("option", { name: "繁體中文" }).click();
  await expect(save).toBeEnabled();
  await appearance.getByRole("button", { name: "Light", exact: true }).click();
  await expect(preferences.getByRole("status")).toContainText("Save to apply");
  await page.route("**/api/settings", (route) => route.fulfill({ status: 500, json: {} }));
  const request = page.waitForRequest(
    (req) => req.method() === "PATCH" && req.url().endsWith("/api/settings"),
  );
  await save.click();
  expect((await request).postDataJSON()).toEqual({ locale: "zh-TW" });
  const region = page.getByRole("region", { name: /^Notifications alt\+t$/i });
  const error = region.getByText("Failed to update settings");
  await expect(error).toBeVisible();

  // Exercise HtmlLangSync's DOM change without a navigation. Keep references
  // to both nodes so replacing a live toast with identical text would fail.
  const original = await error.evaluateHandle((node) => ({
    error: node,
    region: node.closest("section"),
  }));
  await page.evaluate(() => {
    document.documentElement.lang = "zh-TW";
  });
  await expect(page.getByRole("region", { name: /^通知 alt\+t$/i })).toHaveCount(1);
  expect(
    await original.evaluate(
      ({ error, region }) => error.isConnected && region?.isConnected && region.contains(error),
    ),
  ).toBe(true);
  await original.dispose();
  await expect(page.locator("#language-select [data-slot=select-value]")).toHaveText("繁體中文");
  await expect(save).toBeEnabled();
});

test("privacy masks the Settings profile and backup actions are grouped", async ({ page }) => {
  await page.goto("/settings");
  const main = page.getByRole("main");
  const name = main.getByText("E2E Test User", { exact: true });
  await expect(name).toBeVisible();
  await main.getByRole("button", { name: "Hide balances" }).click();
  await expect(name).toHaveCount(0);
  await expect(main.getByText(/@/)).toHaveCount(0);
  await main.getByRole("button", { name: "Show balances" }).click();
  await expect(name).toBeVisible();
  const backup = main.getByRole("region", { name: "Backup & restore" });
  await expect(backup.getByRole("button", { name: "Export backup" })).toBeVisible();
  await expect(backup.locator('input[type="file"]')).toHaveCount(1);
});

test("settings stack independently on desktop and retain their single-column order on mobile", async ({
  page,
  isMobile,
}) => {
  await page.goto("/settings");
  const sections = page
    .locator("main section")
    .filter({ has: page.getByRole("heading", { level: 2 }) });
  await expect(sections).toHaveCount(7);
  await page.evaluate(() => document.fonts.ready);
  const boxes = await sections.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return { title: node.querySelector("h2")?.textContent, left, right, top, bottom };
    }),
  );
  const expectStack = (items: typeof boxes, titles: string[], gap: number) => {
    const stack = [...items].sort((a, b) => a.top - b.top);
    expect(stack.map((item) => item.title)).toEqual(titles);
    for (let i = 1; i < stack.length; i++) {
      expect(stack[i].left).toBe(stack[0].left);
      expect(stack[i].top - stack[i - 1].bottom).toBeCloseTo(gap);
    }
  };
  const left = ["Appearance & display", "Privacy & Security", "About"];
  const right = [
    "Currency & language",
    "Synchronization",
    "Backup & restore",
    isMobile ? "Add to Home Screen" : "Install astt",
  ];
  if (isMobile) {
    expectStack(boxes, [left[0], right[0], left[1], right[1], right[2], left[2], right[3]], 32);
  } else {
    const first = boxes.filter((box) => box.left === boxes[0].left);
    const second = boxes.filter((box) => box.left !== boxes[0].left);
    expectStack(first, left, 24);
    expectStack(second, right, 24);
    expect(second[0].left - first[0].right).toBeCloseTo(32);
  }
});

test("installation help matches the browser and disappears after installation", async ({
  page,
  isMobile,
}) => {
  await page.goto("/settings");
  const main = page.getByRole("main");
  const instructions = main
    .getByRole("listitem")
    .filter({ hasText: isMobile ? "Tap the menu button" : "Find the install icon" });
  await expect(instructions).toBeVisible();
  // The step shows the control to look for, not only its name.
  await expect(instructions.locator("svg")).toBeVisible();
  await expect(main.getByText(/Works in Safari/)).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await expect(instructions).toHaveCount(0);
});

test("iPadOS shows Safari help in a tab and hides it in standalone mode", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperties(navigator, {
      platform: { value: "MacIntel" },
      maxTouchPoints: { value: 5 },
      standalone: { get: () => location.search.includes("standalone") },
    });
  });
  await page.goto("/settings");
  const help = page.getByText("Works in Safari on iPhone and iPad");
  await expect(help).toBeVisible();
  await page.goto("/settings?standalone");
  await expect(page.getByRole("heading", { name: "Backup & restore" })).toBeVisible();
  await expect(help).toHaveCount(0);
});
