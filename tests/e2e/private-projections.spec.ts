import { expect, test } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

test("private projection amounts stay out of the inputs without losing edits", async ({
  page,
}, info) => {
  test.skip(!hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture(
    `e2e-private-${info.project.name.replaceAll(" ", "-").toLowerCase()}@preview.local`,
    1,
  );
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.goto("/projections");
    const savings = page.getByRole("textbox", { name: "Annual Savings" });
    const expenses = page.getByRole("textbox", { name: "Annual Expenses" });
    const toggle = async (show: boolean) => {
      if (info.project.name === "Mobile Chrome") {
        await page
          .locator("header")
          .getByRole("button", { name: show ? "Show values" : "Hide values" })
          .click();
      } else await page.keyboard.press("Control+;");
    };
    await expect(savings).toBeEditable();
    const estimate = await savings.inputValue();
    // A one-year history cannot draw a line, but must still have a visible marker.
    await expect(page.locator(".recharts-line-dot")).toBeVisible();
    await toggle(false);
    for (const field of [savings, expenses]) {
      await expect(field).toHaveValue("");
      await expect(field).not.toBeEditable();
    }
    await toggle(true);
    await expect(savings).toBeEditable();
    await savings.fill("1234");
    await expenses.fill("4321");
    await expenses.blur();
    await toggle(false);
    await expect(savings).toHaveValue("");
    await expect(expenses).toHaveValue("");
    await toggle(true);
    await expect(savings).toHaveValue("1,234");
    await expect(expenses).toHaveValue("4,321");
    await page.reload();
    await expect(savings).toHaveValue("1,234");
    await expect(expenses).toHaveValue("4,321");
    await savings.fill("-5000");
    await savings.blur();
    await expect(savings).toHaveAttribute("aria-invalid", "true");
    await expect(savings).toHaveValue("-5,000");
    await page.reload();
    await expect(savings).toHaveValue("1,234");
    await savings.fill("0");
    await savings.blur();
    await page.reload();
    await expect(savings).toHaveValue("0");
    await savings.clear();
    await savings.blur();
    await expect(savings).toHaveValue(estimate);
    await page.reload();
    await expect(savings).toHaveValue(estimate);
    await expect(expenses).toHaveValue("4,321");
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
