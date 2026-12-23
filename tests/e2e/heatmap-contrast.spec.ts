import { expect, test } from "@playwright/test";
import { ACCOUNT_HEATMAP_COLORS } from "@/lib/account-colors";
import { childColor, tileFill, tileLabelFill } from "@/lib/heatmap-colors";

const SCHEMAS = ["emerald", "anthropic", "ocean", "violet", "amber", "rose"];

function tileCases() {
  const fills = new Set<string>();
  for (const account of ACCOUNT_HEATMAP_COLORS) {
    fills.add(tileFill(account, false, 70)).add(tileFill(account, true, 70));
    for (let tone = 34; tone <= 82; tone += 2) {
      for (let child = 0; child < 8; child++) {
        fills.add(tileFill(childColor(account, child, "holding"), false, tone));
      }
      fills.add(tileFill(childColor(account, 0, "cash"), false, tone));
    }
  }
  return [...fills].map((fill) => ({ fill, label: tileLabelFill(fill) }));
}

// The browser resolves the mixes, so measure there: every tile color a portfolio
// can get, in every color schema and theme.
test("treemap labels keep 4.5:1 on every tile color", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium");
  await page.goto("/settings");
  for (const theme of ["light", "dark"]) {
    for (const schema of SCHEMAS) {
      const worst = await page.evaluate(
        ([theme, schema, cases]) => {
          const html = document.documentElement;
          html.classList.remove("light", "dark");
          html.classList.add(theme);
          if (schema === "emerald") delete html.dataset.colorSchema;
          else html.dataset.colorSchema = schema;

          const probe = document.body.appendChild(document.createElement("i"));
          const context = document
            .createElement("canvas")
            .getContext("2d", { willReadFrequently: true })!;
          const luminance = (color: string) => {
            probe.style.color = "";
            probe.style.color = color;
            if (!probe.style.color) throw new Error(`invalid color ${color}`);
            context.fillStyle = getComputedStyle(probe).color;
            context.fillRect(0, 0, 1, 1);
            const [red, green, blue] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
              const channel = value / 255;
              return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
          };
          let worst = { ratio: Infinity, fill: "" };
          for (const { fill, label } of cases) {
            const [darker, lighter] = [luminance(fill), luminance(label)].sort((a, b) => a - b);
            const ratio = (lighter + 0.05) / (darker + 0.05);
            if (ratio < worst.ratio) worst = { ratio, fill };
          }
          probe.remove();
          return worst;
        },
        [theme, schema, tileCases()] as const,
      );
      expect.soft(worst.ratio, `${schema} ${theme}: ${worst.fill}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});
