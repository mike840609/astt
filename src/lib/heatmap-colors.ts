/** Colors and labels of the portfolio treemap. Plain strings, so the browser
    resolves them again when the theme or color schema changes. */

const CHILD_COLOR_MIX_TARGETS = [
  "var(--chart-8)",
  "var(--chart-9)",
  "var(--chart-2)",
  "var(--chart-7)",
  "var(--chart-3)",
  "var(--chart-4)",
];
const CHILD_COLOR_ACCOUNT_WEIGHTS = [88, 78, 68, 84, 74, 64, 92, 72];
const TILE_BASE = "color-mix(in oklch, var(--muted) 84%, var(--card))";

export function childColor(
  accountColor: string,
  childIndex: number,
  kind: "holding" | "cash",
): string {
  if (kind === "cash") {
    return `color-mix(in oklch, ${accountColor} 44%, var(--muted-foreground))`;
  }

  const targets = CHILD_COLOR_MIX_TARGETS.filter((target) => target !== accountColor);
  const target = targets[childIndex % targets.length] ?? "var(--muted-foreground)";
  const accountWeight =
    CHILD_COLOR_ACCOUNT_WEIGHTS[childIndex % CHILD_COLOR_ACCOUNT_WEIGHTS.length] ?? 82;

  return `color-mix(in oklch, ${accountColor} ${accountWeight}%, ${target})`;
}

export function tileFill(color: string, active: boolean, tone = 64): string {
  const weight = Math.min(82, Math.max(34, tone + (active ? 8 : 0)));
  return `color-mix(in oklch, ${color} ${weight}%, ${TILE_BASE})`;
}

/**
 * Near-black or near-white ink, whichever contrasts more with the tile. Both have
 * the same contrast at a tile luminance of 0.178, and only inks this close to the
 * extremes still reach 4.5:1 there. Chart colors can lie outside sRGB, so the
 * channels are clamped to what the screen shows. The huge factor makes the clamp a
 * switch.
 */
export function tileLabelFill(tile: string): string {
  const luminance = "(0.2126 * clamp(0, r, 1) + 0.7152 * clamp(0, g, 1) + 0.0722 * clamp(0, b, 1))";
  const ink = `clamp(0.0004, (0.178 - ${luminance}) * 1e8, 0.985)`;
  return `color(from ${tile} srgb-linear ${ink} ${ink} ${ink})`;
}

// Advance widths at the 11 px semibold label size.
const WIDE_CHAR = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/;
const charWidth = (char: string) => (WIDE_CHAR.test(char) ? 11 : 7);

/** Shortens a name to the pixels a tile has. SVG text is not clipped by its tile. */
export function fitTileLabel(text: string, width: number): string {
  const chars = [...text];
  if (chars.reduce((sum, char) => sum + charWidth(char), 0) <= width) return text;
  let room = width - 11;
  let end = 0;
  while (end < chars.length && room >= charWidth(chars[end])) room -= charWidth(chars[end++]);
  return `${chars.slice(0, end).join("").trimEnd()}…`;
}
