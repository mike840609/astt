import { test, expect } from "@playwright/test";

test("desktop sidebar persists and quick add works repeatedly on the current page", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium");
  await page.goto("/accounts");
  const sidebar = page
    .locator("aside")
    .filter({ has: page.getByRole("button", { name: "Quick add" }) });
  const toggle = sidebar.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ });
  const currentPage = sidebar.locator('nav [aria-current="page"]');
  await expect(currentPage).toHaveAttribute("href", "/accounts");
  await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 20000 });
  expect((await toggle.boundingBox())!.y).toBeLessThan(80);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar).toHaveCSS("width", "72px");
  await expect(currentPage).toHaveAccessibleName("Accounts");
  const logo = toggle.locator("svg").first();
  const panel = toggle.locator("svg").last();
  await expect(logo).toHaveCSS("opacity", "1");
  await expect(panel).toHaveCSS("opacity", "0");
  await toggle.hover();
  await expect(logo).toHaveCSS("opacity", "0");
  await expect(panel).toHaveCSS("opacity", "1");
  await page.mouse.move(400, 200);
  await expect(logo).toHaveCSS("opacity", "1");
  await sidebar.getByRole("button", { name: "Quick add" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(toggle).toBeFocused();
  await expect(panel).toHaveCSS("opacity", "1");
  for (const key of ["Control+b", "Meta+b"]) {
    await sidebar.getByRole("button", { name: "Quick add" }).click();
    await page.getByRole("menuitem", { name: "Add account", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(page).toHaveURL(/\/accounts$/);
    await dialog.locator("input").first().focus();
    await page.keyboard.press(key);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", key === "Control+b" ? "false" : "true");
    await page.keyboard.press(key);
    await expect(toggle).toHaveAttribute("aria-expanded", key === "Control+b" ? "true" : "false");
  }
});

test("mobile dashboard moves quick actions into search and ignores desktop shortcuts", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "Mobile Chrome");
  await page.goto("/");
  const search = page.getByRole("button", { name: /Search accounts, holdings or actions/ });
  await expect(search).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("button", { name: "Quick add" })).toHaveCount(0);
  await search.tap();
  const input = page.getByRole("combobox");
  await expect(input).toBeVisible({ timeout: 15000 });
  await input.fill("Add account");
  await expect(page.getByRole("option", { name: "Add account", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await page.keyboard.press("Control+b");
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quick add" })).toHaveCount(1);
  const collapse = page.getByRole("button", { name: "Collapse sidebar" });
  await collapse.tap();
  const expand = page.getByRole("button", { name: "Expand sidebar" });
  await expect(expand.locator("svg").first()).toHaveCSS("opacity", "1");
  await expand.tap();
  await expect(collapse).toBeVisible();
});

test("desktop profile menu keeps privacy and settings accessible at both widths", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium");
  await page.goto("/");
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  const profile = page.getByRole("button", { name: "Profile menu" });
  await expect(profile).toBeVisible({ timeout: 20000 });
  await expect(page.locator("aside a[href='/settings']")).toHaveCount(0);
  await profile.click();
  const menu = page.getByRole("menu");
  const item = (name: RegExp) => page.getByRole("menuitem", { name });
  const separators = menu.getByRole("separator");
  await expect(separators).toHaveCount(3);
  await expect(menu.locator('[role="separator"] + [role="menuitem"]').nth(1)).toHaveText(
    "Settings",
  );
  await expect(item(/What's New/)).toHaveAttribute("href", "/changelog");
  const github = item(/View source on GitHub/);
  await expect(github).toBeVisible();
  await expect(github).toHaveAttribute("href", "https://github.com/mike840609/astt");
  await expect(github).toHaveAttribute("target", "_blank");
  await expect(github).toHaveAttribute("rel", "noopener noreferrer");
  await expect(item(/Sign Out/)).toBeVisible();
  await item(/Hide values/).click();
  // The closing popup can still expose the new privacy label during its exit
  // animation. Wait for it to unmount before opening the next menu.
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
  await profile.click();
  await expect(menu).not.toContainText("@");
  await expect(item(/Show values/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
  await page.keyboard.press("Control+;");
  await profile.click();
  await expect(item(/Hide values/)).toBeVisible();
  await expect(menu.getByRole("menuitemradio")).toHaveCount(3);
  for (const name of ["Light", "System", "Dark"]) {
    const option = menu.getByRole("menuitemradio", { name });
    await option.click();
    await expect(option).toHaveAttribute("aria-checked", "true");
    await expect(menu).toHaveCount(1);
  }
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.locator("aside").first()).toHaveCSS("width", "72px");
  await page.setViewportSize({ width: 1280, height: 600 });
  const history = page.locator("aside nav a[href='/history']");
  await expect(history).toBeInViewport({ ratio: 1 });
  await profile.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(history).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText("History");
  await profile.click();
  await expect(github).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await item(/Keyboard shortcuts/).click();
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await profile.click();
  await item(/Settings/).click();
  await expect(page).toHaveURL(/\/settings$/, { timeout: 20000 });
});

test("desktop command palette keeps shortcuts separate and respects privacy for recent commands", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium");
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/");
  const search = page.getByRole("button", { name: "Open command palette" });
  await search.click();
  const dialog = page.getByRole("dialog");
  const input = dialog.getByRole("combobox");
  const options = dialog.getByRole("option");
  const recent = dialog.getByText("Recent", { exact: true });
  await expect(input).toBeFocused();
  await expect(options.first()).toHaveText("Add holding");
  await expect(recent).toHaveCount(0);
  await input.fill("History");
  await page.keyboard.press("?");
  await expect(dialog.getByRole("heading", { name: "Keyboard shortcuts" })).toBeVisible();
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("History");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/history$/);
  await page.keyboard.press("Control+k");
  await expect(recent).toBeVisible();
  await expect(options.first()).toContainText("History");
  await expect(options.filter({ hasText: "History" })).toHaveCount(1);
  await page.keyboard.press("End");
  await expect(dialog.getByRole("button", { name: /Shortcuts/ })).toBeInViewport();
  await input.fill("Toggle privacy mode");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await search.click();
  await expect(input).toBeFocused();
  await expect(recent).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(search).toBeFocused();
});

test("desktop portfolio search distinguishes destinations and stays local while typing", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium");
  await page.setViewportSize({ width: 1279, height: 720 });
  let previewRequests = 0;
  await page.route("**/api/command-search/preview", (route) => {
    previewRequests++;
    return route.fulfill({
      json: {
        data: {
          "holding-h1": {
            kind: "holding",
            currency: "USD",
            costCurrency: "USD",
            quantity: "2",
            marketValue: "250",
            price: "125",
            averageCost: "100",
            returnRatio: "0.25",
            multiplier: null,
            time: { at: "2026-05-06T01:45:00.000Z", source: "quote" },
          },
          "stock-s1": {
            kind: "stock",
            price: "125",
            currency: "USD",
            recordPrice: "100",
            recordCurrency: "USD",
            changeRatio: "0.25",
            time: { at: "2026-05-06T02:00:00.000Z", source: "sync" },
          },
          "goal-g1": {
            kind: "goal",
            currency: "USD",
            progress: "0.4",
            current: "4000",
            target: "10000",
            remaining: "6000",
          },
          "account-a1": {
            kind: "account",
            currency: "USD",
            count: 1,
            cash: "30",
            invested: "250",
            total: "280",
          },
        },
      },
    });
  });
  let requests = 0;
  await page.route("**/api/command-search", (route) => {
    requests++;
    return route.fulfill({
      json: {
        data: {
          accounts: [
            {
              id: "a1",
              name: "Brokerage",
              currency: "USD",
              holdings: [{ id: "h1", symbol: "AAPL", name: "Apple Inc." }],
            },
          ],
          stocks: [{ id: "s1", symbol: "AAPL", name: "Apple Inc." }],
          goals: [{ id: "g1", name: "Retirement" }],
        },
      },
    });
  });
  await page.goto("/");
  const open = page.getByRole("button", { name: "Open command palette" });
  await open.click();
  const dialog = page.getByRole("dialog");
  const input = dialog.getByRole("combobox");
  const options = dialog.getByRole("option");
  const preview = dialog.getByRole("region", { name: "Portfolio preview" });
  await input.fill("> add");
  await expect(options).toHaveCount(2);
  expect(requests).toBe(0);
  const removeScope = (name: string) =>
    dialog.getByRole("button", { name: `Remove ${name} filter` });
  await expect(input).toHaveValue("add");
  await expect(dialog.locator("[cmdk-group-heading]")).toHaveCount(0);
  await removeScope("Actions").click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("add");
  await input.fill("蘋果");
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText("Brokerage");
  await expect(preview).toHaveCount(0);
  expect(previewRequests).toBe(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(preview).toContainText("$250.00");
  await expect(preview).toContainText("+25.00%");
  await expect(preview.locator("time")).toHaveAttribute("datetime", "2026-05-06T01:45:00.000Z");
  await expect(preview).toContainText("Quoted");
  const width = (await dialog.boundingBox())!.width;
  const height = (await dialog.boundingBox())!.height;
  expect(width).toBeGreaterThanOrEqual(880);
  await page.keyboard.press("ArrowDown");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await expect(options.last()).toContainText("Watchlist");
  await expect(preview).toContainText("Watchlist");
  await expect(preview).toContainText("Recorded price");
  await expect(preview).toContainText("+25.00%");
  await expect(preview).toContainText("Updated");
  await expect(preview.locator("time")).toHaveAttribute("datetime", "2026-05-06T02:00:00.000Z");
  await expect(dialog).not.toContainText("$250.00");
  expect((await dialog.boundingBox())!.height).toBe(height);
  expect((await dialog.boundingBox())!.width).toBe(width);
  await input.fill("＄ aapl");
  await expect(input).toHaveValue("aapl");
  await expect(removeScope("Holdings")).toBeVisible();
  await expect(dialog.locator("[cmdk-group-heading]")).toHaveCount(0);
  await expect(options).toHaveCount(1);
  await expect(options.first().locator("mark")).toHaveText("AAPL");
  await expect(preview).toContainText("Average cost");
  await removeScope("Holdings").focus();
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("aapl");
  await expect(options).toHaveCount(2);
  await input.fill("@");
  await expect(removeScope("Accounts")).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(options).toHaveCount(1);
  await expect(preview).toContainText("$280.00");
  await input.fill("#");
  await expect(removeScope("Goals")).toBeVisible();
  await expect(options).toHaveCount(1);
  await expect(preview).toContainText("Retirement");
  await expect(preview).toContainText("40.0%");
  await expect(preview.getByRole("progressbar")).toHaveAttribute("value", "0.4");
  for (const amount of ["$4,000.00", "$10,000.00", "$6,000.00"])
    await expect(preview).toContainText(amount);
  await expect(preview.locator("time")).toHaveCount(0);
  const searchX = (await dialog.boundingBox())!.x;
  await input.press("Backspace");
  await expect(removeScope("Goals")).toHaveCount(0);
  await input.fill("aapl");
  await expect(preview).toContainText("Average cost");
  const inputX = (await input.boundingBox())!.x;
  for (const term of ["AAPLZZ", "History", "> sync", "# nothing"]) {
    await input.fill(term);
    await expect(preview).toHaveCount(0);
    expect((await dialog.boundingBox())!.width).toBe(width);
    expect((await dialog.boundingBox())!.x).toBe(searchX);
    if (term === "AAPLZZ" || term === "History")
      expect((await input.boundingBox())!.x).toBe(inputX);
  }
  await expect(options).toHaveCount(0);
  await input.clear();
  await expect(removeScope("Goals")).toBeVisible();
  await input.press("Backspace");
  expect((await dialog.boundingBox())!.width).toBeLessThan(width);
  await input.fill("aapl");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await expect(options.first().locator("mark")).toHaveText("AAPL");
  await input.fill("USD");
  await expect(options).toHaveCount(1);
  await input.fill("Toggle privacy mode");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await open.click();
  await input.fill("AAPL");
  await expect(options).toHaveCount(0);
  await expect(dialog.getByRole("status")).toContainText("privacy mode");
  await input.fill("$");
  await expect(options).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await input.fill("#");
  await expect(options).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  expect(previewRequests).toBe(1);
  expect(requests).toBe(1);
});

test("desktop search keeps utilities out of the default list and offers three ways to clear recents", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium");
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  const input = dialog.getByRole("combobox");
  const options = dialog.getByRole("option");
  const recent = dialog.getByText("Recent", { exact: true });
  const open = page.getByRole("button", { name: "Open command palette" });
  await open.click();
  await expect(input).toBeFocused();
  for (const label of [
    "Toggle privacy mode",
    "Toggle sidebar collapse",
    "Sign Out",
    "What's New",
  ]) {
    const result = options.filter({ hasText: label });
    await expect(result).toHaveCount(0);
    await input.fill(label);
    await expect(result).toBeVisible();
    await input.clear();
  }
  for (const method of ["keyboard", "row", "all"]) {
    await input.fill("History");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/history$/);
    await expect(dialog).toBeHidden();
    await open.click();
    await expect(recent).toBeVisible();
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    if (method === "keyboard") await page.keyboard.press("Shift+Delete");
    if (method === "row") {
      await options.first().hover();
      await dialog.getByRole("button", { name: "Remove History from Recent" }).click();
    }
    if (method === "all") await dialog.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(recent).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(options.filter({ hasText: "History" })).toHaveCount(1);
  }
  await page.keyboard.press("Escape");
  await open.click();
  await expect(recent).toHaveCount(0);
});

test("desktop search retries index and preview failures independently without losing the query", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium");
  await page.setViewportSize({ width: 1440, height: 900 });
  let indexCalls = 0;
  let previewCalls = 0;
  await page.route("**/api/command-search", (route) => {
    if (++indexCalls === 1) return route.fulfill({ status: 503 });
    return route.fulfill({
      json: {
        data: {
          accounts: [{ id: "a", name: "Brokerage", currency: "USD", holdings: [] }],
          stocks: [],
          goals: [],
        },
      },
    });
  });
  await page.route("**/api/command-search/preview", (route) => {
    if (++previewCalls === 1) return route.fulfill({ status: 503 });
    return route.fulfill({
      json: {
        data: {
          "account-a": {
            kind: "account",
            currency: "USD",
            cash: "125",
            invested: "0",
            total: "125",
            count: 0,
          },
        },
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Open command palette" }).click();
  const dialog = page.getByRole("dialog");
  const input = dialog.getByRole("combobox");
  const retry = dialog.getByRole("button", { name: "Try again" });
  await input.fill("History");
  await expect(retry).toBeVisible();
  await expect(dialog.getByRole("option", { name: /History/ })).toBeVisible();
  await input.fill("@ Broker");
  await retry.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Broker");
  await expect(dialog.getByRole("button", { name: "Remove Accounts filter" })).toBeVisible();
  const preview = dialog.getByRole("region", { name: "Portfolio preview" });
  const retryPreview = preview.getByRole("button", { name: "Try again" });
  await retryPreview.focus();
  await page.keyboard.press("Enter");
  await expect(preview).toContainText("$125.00");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Broker");
  await expect(dialog.getByRole("button", { name: "Remove Accounts filter" })).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect([indexCalls, previewCalls]).toEqual([2, 2]);
});

test("the transactions command opens the chosen account's transaction history", async ({
  page,
  request,
}, info) => {
  test.skip(info.project.name !== "chromium");
  const name = `E2E command ${Date.now()}`;
  const created = await request.post("/api/accounts", {
    data: { name, type: "ASSET", category: "BANK", currency: "USD", cashBalance: 0 },
  });
  expect(created.status()).toBe(201);
  const { data: account } = await created.json();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Open command palette" }).click();
    const dialog = page.getByRole("dialog");
    const input = dialog.getByRole("combobox");
    await input.fill("> transactions");
    await dialog.getByRole("option", { name: /View transactions/ }).click();
    await expect(input).toHaveValue("");
    await expect(dialog.getByRole("button", { name: "Remove Actions filter" })).toHaveCount(0);
    await input.press("Escape");
    await expect(input).toHaveValue("transactions");
    await expect(dialog.getByRole("button", { name: "Remove Actions filter" })).toBeVisible();
    await input.press("Enter");
    await expect(input).toHaveValue("");
    await input.fill(name);
    await dialog.getByRole("option").filter({ hasText: name }).click();
    await expect(page).toHaveURL(`/accounts/${account.id}`);
    const history = page.getByRole("heading", { name: "Transaction History", exact: true });
    await expect(history).toBeInViewport();
    await expect(history).toBeFocused();
  } finally {
    await request.delete(`/api/accounts/${account.id}`);
  }
});

test("desktop scope chips support keyboard editing, shortcuts and IME composition", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium");
  await page.goto("/");
  await page.getByRole("button", { name: "Open command palette" }).click();
  const dialog = page.getByRole("dialog");
  const input = dialog.getByRole("combobox");
  const chip = dialog.getByRole("button", { name: "Remove Actions filter" });
  await expect(input).toBeFocused();
  await page.keyboard.type("> add holding");
  await expect(input).toHaveValue("add holding");
  await expect(chip).toBeVisible();
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("?");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(input).toHaveValue("add holding");
  await expect(chip).toBeVisible();
  await input.fill("a");
  await input.press("Backspace");
  await expect(input).toHaveValue("");
  await expect(chip).toBeVisible();
  await input.dispatchEvent("keydown", { key: "Backspace", code: "Backspace", isComposing: true });
  await expect(chip).toBeVisible();
  await input.press("Backspace");
  await expect(chip).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(dialog.getByText("Quick actions", { exact: true })).toBeVisible();
});
