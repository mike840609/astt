import { expect, test, type Browser } from "@playwright/test";
import pg from "pg";
import { hasAnalysisFixtureDatabase } from "./analysis-fixture";

const PASSWORD = process.env.E2E_PASSWORD || "e2e-smoke-test";

// The internal login has one shared user, so these run in order in one project.
test.describe.configure({ mode: "serial" });

let pool: pg.Pool;
let original: string;

test.beforeEach(async ({}, info) => {
  test.skip(!hasAnalysisFixtureDatabase() || info.project.name !== "chromium");
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const { rows } = await pool.query<{ locale: string }>(
    `SELECT s."locale" FROM "Setting" s JOIN "User" u ON u."id" = s."userId" WHERE u."email" = $1`,
    ["e2e-test@preview.local"],
  );
  original = rows[0].locale;
  await saveLocale("zh-TW");
});

test.afterEach(async () => {
  if (!pool) return;
  if (original) await saveLocale(original);
  await pool.end();
});

function saveLocale(locale: string) {
  return pool.query(
    `UPDATE "Setting" SET "locale" = $1 WHERE "userId" = (SELECT "id" FROM "User" WHERE "email" = $2)`,
    [locale, "e2e-test@preview.local"],
  );
}

async function newDevice(browser: Browser) {
  const context = await browser.newContext({
    locale: "en-US",
    storageState: { cookies: [], origins: [] },
    // Its own address, so that other specs do not use up the limit on sign-ins.
    extraHTTPHeaders: { "x-forwarded-for": "198.51.100.103" },
  });
  return { context, page: await context.newPage() };
}

test("signing in on a new device switches to the account's language", async ({ browser }) => {
  const { context, page } = await newDevice(browser);
  try {
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    const password = page.getByLabel("Internal test password");
    if (await password.count()) await password.fill(PASSWORD);
    await page.getByRole("button", { name: "Internal Test Login" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name: "帳戶" }).first()).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-TW");
    await page.goto("/accounts");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-TW");
  } finally {
    await context.close();
  }
});

test("a language chosen on the device wins over the account's", async ({ browser }) => {
  const { context, page } = await newDevice(browser);
  try {
    await page.goto("/landing");
    await page.getByRole("button", { name: "Simplified Chinese" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await page.goto("/login");
    const { csrfToken } = (await (await page.request.get("/api/auth/csrf")).json()) as {
      csrfToken: string;
    };
    // The direct callback is the route Google returns to as well.
    await page.request.post("/api/auth/callback/credentials", {
      form: { csrfToken, password: PASSWORD, json: "true" },
    });
    await page.goto("/accounts");
    await expect(page).toHaveURL(/\/accounts$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  } finally {
    await context.close();
  }
});

test("the sign-in callback route sets the language too", async ({ browser }) => {
  const { context, page } = await newDevice(browser);
  try {
    await page.goto("/login");
    const { csrfToken } = (await (await page.request.get("/api/auth/csrf")).json()) as {
      csrfToken: string;
    };
    await page.request.post("/api/auth/callback/credentials", {
      form: { csrfToken, password: PASSWORD, json: "true" },
    });
    await page.goto("/accounts");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-TW");
  } finally {
    await context.close();
  }
});

test("a language changed on another device is followed at the next sign-in", async ({
  browser,
}) => {
  const { context, page } = await newDevice(browser);
  const signIn = async () => {
    await page.goto("/login");
    const { csrfToken } = (await (await page.request.get("/api/auth/csrf")).json()) as {
      csrfToken: string;
    };
    await page.request.post("/api/auth/callback/credentials", {
      form: { csrfToken, password: PASSWORD, json: "true" },
    });
    await page.goto("/accounts");
  };
  try {
    await signIn();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-TW");
    await saveLocale("en-US");
    await context.clearCookies({ name: /session-token/ });
    await signIn();
    await expect(page).toHaveURL(/\/accounts$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  } finally {
    await context.close();
  }
});
