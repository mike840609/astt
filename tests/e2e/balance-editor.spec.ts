import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

async function createAccount(
  request: APIRequestContext,
  data: { type?: string; category?: string; cashBalance: number },
) {
  const res = await request.post("/api/accounts", {
    data: {
      name: `E2E balance ${Date.now()}`,
      type: "ASSET",
      category: "BANK",
      currency: "USD",
      ...data,
    },
  });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { data: { id: string } }).data.id;
}

const edit = (page: Page, value: string) =>
  page.getByRole("main").getByRole("button", { name: `${value}. Edit` });

function countPatches(page: Page, id: string) {
  const bodies: Record<string, unknown>[] = [];
  page.on("request", (req) => {
    if (req.method() === "PATCH" && req.url().endsWith(`/api/accounts/${id}`))
      bodies.push(req.postDataJSON());
  });
  return bodies;
}

test("the balance editor opens on the current balance and works from the keyboard", async ({
  page,
}) => {
  const id = await createAccount(page.request, { cashBalance: 1234.5678 });
  const patches = countPatches(page, id);
  try {
    await page.goto(`/accounts/${id}`);
    await edit(page, "$1,235").click();
    const amount = page.getByLabel("New balance");
    // The stored precision, all of it selected, so typing replaces it.
    await expect(amount).toHaveValue("1,234.5678");
    await expect(amount).toBeFocused();
    await page.keyboard.type("77");
    await expect(amount).toHaveValue("77");

    // Escape drops the draft and gives focus back.
    await page.getByPlaceholder(/salary/i).fill("not saved");
    await page.keyboard.press("Escape");
    await expect(edit(page, "$1,235")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(amount).toHaveValue("1,234.5678");
    await expect(page.getByPlaceholder(/salary/i)).toHaveValue("");

    // Enter on an untouched value changes nothing.
    await page.keyboard.press("Enter");
    await expect(edit(page, "$1,235")).toBeFocused();
    expect(patches).toEqual([]);

    await page.keyboard.press("Enter");
    await page.keyboard.type("2000.12345678");
    await page.keyboard.press("Enter");
    await expect(edit(page, "$2,000")).toBeFocused();
    expect(patches).toMatchObject([{ cashBalance: 2000.12345678 }]);

    // Cancel resets the date and note as well.
    await edit(page, "$2,000").click();
    const day = page.getByLabel("Occurred on");
    const today = await day.inputValue();
    await day.fill("2026-01-05");
    await page.getByRole("button", { name: "Cancel" }).click();
    await edit(page, "$2,000").click();
    await expect(day).toHaveValue(today);
    await expect(amount).toHaveValue("2,000.12345678");
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("Enter that confirms an IME composition does not save the balance", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Uses a desktop IME through CDP");
  const id = await createAccount(page.request, { cashBalance: 100 });
  const patches = countPatches(page, id);
  try {
    await page.goto(`/accounts/${id}`);
    await edit(page, "$100").click();
    await page.keyboard.type("250");
    await page.getByPlaceholder(/salary/i).focus();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "薪", selectionStart: 1, selectionEnd: 1 });
    // What an IME sends: the key is Enter, the code is 229 (being processed).
    const processed = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 229 };
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...processed });
    await cdp.send("Input.insertText", { text: "薪水" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...processed });
    await expect(page.getByPlaceholder(/salary/i)).toHaveValue("薪水");
    expect(patches).toEqual([]);
    await cdp.send("Input.imeSetComposition", { text: "新", selectionStart: 1, selectionEnd: 1 });
    const escape = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 229 };
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...escape });
    await expect(page.getByLabel("New balance")).toHaveValue("250");

    await cdp.send("Input.insertText", { text: "" });
    await page.keyboard.press("Enter");
    await expect(edit(page, "$250")).toBeVisible();
    expect(patches).toHaveLength(1);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("the quick balance link opens the editor on the current balance too", async ({ page }) => {
  const id = await createAccount(page.request, { cashBalance: 98765 });
  try {
    await page.goto(`/accounts/${id}?quick=balance`);
    const amount = page.getByLabel("New balance");
    await expect(amount).toHaveValue("98,765");
    await expect(amount).toBeFocused();
    await page.keyboard.type("5");
    await expect(amount).toHaveValue("5");
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("privacy mode never fills in the balance", async ({ page }) => {
  const id = await createAccount(page.request, { cashBalance: 98765 });
  try {
    await page.addInitScript(() => localStorage.setItem("asset-tracker:v1:privacy-mode", "true"));
    await page.goto(`/accounts/${id}?quick=balance`);
    const amount = page.getByLabel("New balance");
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue("");
    await expect(amount).toHaveAttribute("placeholder", "Enter new balance");
    expect(await page.getByRole("main").innerHTML()).not.toContain("98,765");
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("hiding values closes an open balance editor", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Uses the desktop shortcut");
  const id = await createAccount(page.request, { cashBalance: 98765 });
  try {
    await page.goto(`/accounts/${id}`);
    await edit(page, "$98,765").click();
    await expect(page.getByLabel("New balance")).toHaveValue("98,765");
    // The shortcut is ignored while typing.
    await page.getByLabel("New balance").blur();
    await page.keyboard.press("Control+;");
    await expect(page.getByLabel("New balance")).toHaveCount(0);
    await expect(edit(page, "***")).toBeVisible();
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("an overdrawn balance can be entered without a minus key", async ({ page, isMobile }) => {
  const id = await createAccount(page.request, { cashBalance: 100 });
  try {
    await page.goto(`/accounts/${id}`);
    await edit(page, "$100").click();
    const amount = page.getByLabel("New balance");
    const sign = page.getByRole("button", { name: "Negative amount" });
    await amount.fill("250.5");
    await expect(sign).toHaveAttribute("aria-pressed", "false");
    if (isMobile) {
      const box = await sign.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await sign.tap();
    } else await sign.click();
    await expect(amount).toHaveValue("-250.5");
    await expect(sign).toHaveAttribute("aria-pressed", "true");
    // The keypad must stay open.
    await expect(amount).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(edit(page, "-$251")).toBeVisible();
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a debt cannot be typed as a negative balance", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Same component on phones");
  const id = await createAccount(page.request, {
    type: "LIABILITY",
    category: "LOAN",
    cashBalance: 500,
  });
  try {
    await page.goto(`/accounts/${id}`);
    await page.getByRole("button", { name: /Cash Balance \$500\. Edit/ }).click();
    await expect(page.getByRole("button", { name: "Negative amount" })).toHaveCount(0);
    await page.keyboard.type("-7");
    await expect(page.getByLabel("New balance")).toHaveValue("7");
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("an amount equal to the one on the page is still saved", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Same component on phones");
  const id = await createAccount(page.request, { cashBalance: 1000 });
  try {
    await page.goto(`/accounts/${id}`);
    await edit(page, "$1,000").click();
    // Changed in another tab: this page still shows the old balance.
    await page.request.patch(`/api/accounts/${id}`, { data: { cashBalance: 1500 } });
    await page.getByLabel("New balance").fill("1000");
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("New balance")).toHaveCount(0);
    const { data } = await (await page.request.get(`/api/accounts/${id}`)).json();
    expect(Number(data.cashBalance)).toBe(1000);
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});

test("a note without a new balance is not dropped silently", async ({ page }) => {
  const id = await createAccount(page.request, { cashBalance: 1000 });
  const patches = countPatches(page, id);
  try {
    await page.goto(`/accounts/${id}`);
    await edit(page, "$1,000").click();
    const amount = page.getByLabel("New balance");
    await page.getByPlaceholder(/salary/i).fill("July salary");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Enter a new balance to save the note and date.")).toBeVisible();
    await expect(amount).toBeFocused();
    await expect(page.getByPlaceholder(/salary/i)).toHaveValue("July salary");
    expect(patches).toEqual([]);

    // The same for an amount that changes nothing.
    await amount.fill("1000");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Enter a new balance to save the note and date.")).toBeVisible();
    await amount.fill("1200");
    await page.keyboard.press("Enter");
    await expect(edit(page, "$1,200")).toBeVisible();
    expect(patches.at(-1)).toMatchObject({ cashBalance: 1200, note: "July salary" });
  } finally {
    await page.request.delete(`/api/accounts/${id}`);
  }
});
