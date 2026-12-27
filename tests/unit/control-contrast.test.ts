import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Oklch = [lightness: number, chroma: number, hue: number];

const css = readFileSync("src/app/globals.css", "utf8");

function tokens(selector: string): Record<string, Oklch> {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `${selector} not found`).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+): oklch\(([\d.]+) ([\d.]+) ([\d.]+)\);/g)].map(
      ([, name, l, c, h]) => [name, [Number(l), Number(c), Number(h)] as Oklch],
    ),
  );
}

/** WCAG relative luminance, clipped to sRGB the way a browser paints it. */
function luminance([lightness, chroma, hue]: Oklch): number {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const [red, green, blue] = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel) => Math.min(1, Math.max(0, channel)));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: Oklch, other: Oklch): number {
  const [darker, lighter] = [luminance(one), luminance(other)].sort((x, y) => x - y);
  return (lighter + 0.05) / (darker + 0.05);
}

const schemas = [...css.matchAll(/^:root\[data-color-schema="(\w+)"\] \{/gm)].map((m) => m[1]);
const combinations = [undefined, ...schemas].flatMap((schema) => {
  const light = {
    ...tokens(":root"),
    ...(schema && tokens(`:root[data-color-schema="${schema}"]`)),
  };
  const dark = {
    ...light,
    ...tokens(".dark"),
    ...(schema && tokens(`:root[data-color-schema="${schema}"]`)),
    ...(schema && tokens(`.dark[data-color-schema="${schema}"]`)),
  };
  // The plain look swaps the dark palette for one neutral charcoal.
  const plainDark = ':root.dark:not([data-look="classic"])';
  const plain = {
    ...dark,
    ...tokens(plainDark),
    ...(schema && tokens(`${plainDark}[data-color-schema="${schema}"]`)),
  };
  const name = schema ?? "emerald";
  return [
    { name: `${name} light`, palette: light },
    { name: `${name} dark plain`, palette: plain },
    { name: `${name} dark classic`, palette: dark },
  ];
});

describe("control stroke (--input)", () => {
  it("covers every color schema in light, dark and classic dark", () => {
    expect(combinations).toHaveLength(18);
  });

  // WCAG 1.4.11: fields, selects, outline buttons and slider tracks must stand
  // out from whatever they sit on.
  it.each(combinations)("$name reaches 3:1 on every surface that holds controls", ({ palette }) => {
    for (const surface of ["background", "card", "popover", "muted"]) {
      expect(contrast(palette.input, palette[surface]), surface).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(combinations)("$name keeps dividers quieter than controls", ({ palette }) => {
    expect(contrast(palette.border, palette.card)).toBeLessThan(2);
  });
});

describe("text on the plain dark palette", () => {
  const plain = combinations.filter(({ name }) => name.endsWith("dark plain"));

  it.each(plain)("$name keeps text and actions readable", ({ palette }) => {
    for (const surface of ["background", "card", "popover", "muted"]) {
      expect(contrast(palette.foreground, palette[surface]), surface).toBeGreaterThanOrEqual(7);
      expect(
        contrast(palette["muted-foreground"], palette[surface]),
        surface,
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(palette.primary, palette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette["primary-foreground"], palette.primary)).toBeGreaterThanOrEqual(4.5);
  });
});
