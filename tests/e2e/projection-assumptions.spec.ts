import { expect, test, type Page } from "@playwright/test";
import {
  authenticateAnalysisFixture,
  cleanupAnalysisFixture,
  hasAnalysisFixtureDatabase,
  seedAnalysisFixture,
} from "./analysis-fixture";

const fields = (page: Page) => ({
  rate: page.getByRole("slider", { name: "Expected Annual Return" }),
  inflation: page.getByRole("slider", { name: "Inflation" }),
  withdrawal: page.getByRole("slider", { name: "Withdrawal Rate" }),
  expenses: page.getByRole("textbox", { name: "Annual Expenses" }),
  savings: page.getByRole("textbox", { name: "Annual Savings" }),
});

test("projection assumptions are remembered on this device until sign-out", async ({
  page,
}, info) => {
  test.skip(!hasAnalysisFixtureDatabase());
  const fixture = await seedAnalysisFixture(
    `e2e-assumptions-${info.project.name.replaceAll(" ", "-").toLowerCase()}@preview.local`,
    1,
  );
  const hydrationErrors: string[] = [];
  const watch = (target: Page) =>
    target.on("console", (message) => {
      if (/hydrat|did not match|#418/i.test(message.text())) hydrationErrors.push(message.text());
    });
  watch(page);
  try {
    await authenticateAnalysisFixture(page.context(), fixture);
    await page.goto("/projections");
    const first = fields(page);
    await expect(first.savings).toBeEditable();
    const estimate = await first.savings.inputValue();
    await first.rate.fill("5.5");
    await first.inflation.fill("3.1");
    await first.withdrawal.fill("3.3");
    await first.expenses.fill("40000");
    await first.savings.fill("1234");
    await first.savings.blur();

    // A new tab, not a reload: it does not share sessionStorage.
    const tab = await page.context().newPage();
    watch(tab);
    // Record every value the sliders show, to catch a jump from the default.
    await tab.addInitScript(() => {
      const seen = new Set<string>();
      (window as unknown as { seen: Set<string> }).seen = seen;
      const read = () => {
        const slider = document.querySelector<HTMLInputElement>('input[type="range"]');
        if (slider && slider.checkVisibility({ visibilityProperty: true })) seen.add(slider.value);
        requestAnimationFrame(read);
      };
      requestAnimationFrame(read);
    });
    await tab.goto("/projections");
    const second = fields(tab);
    await expect(second.rate).toHaveValue("5.5");
    await expect(second.inflation).toHaveValue("3.1");
    await expect(second.withdrawal).toHaveValue("3.3");
    await expect(second.expenses).toHaveValue("40,000");
    await expect(second.savings).toHaveValue("1,234");
    expect(
      await tab.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen]),
    ).toEqual(["5.5"]);

    await second.savings.fill("-1");
    await tab.getByRole("button", { name: "Restore defaults" }).click();
    await expect(second.rate).toHaveValue("7");
    await expect(second.inflation).toHaveValue("2.5");
    await expect(second.withdrawal).toHaveValue("4");
    await expect(second.expenses).toHaveValue("");
    await expect(second.savings).toHaveValue(estimate);
    await tab.reload();
    await expect(second.rate).toHaveValue("7");
    await expect(second.expenses).toHaveValue("");

    // The rates stay on the device; the amounts are private and go with the session.
    await second.rate.fill("6");
    await second.expenses.fill("40000");
    await second.expenses.blur();
    await tab.context().clearCookies();
    await tab.goto("/login");
    await expect
      .poll(() => tab.evaluate(() => Object.values(localStorage).filter((v) => v === "40000")))
      .toEqual([]);
    await authenticateAnalysisFixture(tab.context(), fixture);
    await tab.goto("/projections");
    await expect(second.rate).toHaveValue("6");
    await expect(second.expenses).toHaveValue("");
    expect(hydrationErrors).toEqual([]);
  } finally {
    await cleanupAnalysisFixture(fixture);
  }
});
