---
name: astt
description: A private balance sheet for assets, debts and net worth over time, native on the phone and dense on the desktop.
colors:
  background: "oklch(0.99 0.003 260)"
  foreground: "oklch(0.15 0.02 260)"
  card: "oklch(1 0 0)"
  card-foreground: "oklch(0.15 0.02 260)"
  primary: "oklch(0.485 0.16 150)"
  primary-foreground: "oklch(0.98 0.005 150)"
  secondary: "oklch(0.96 0.01 260)"
  secondary-foreground: "oklch(0.2 0.02 260)"
  muted: "oklch(0.96 0.01 260)"
  muted-foreground: "oklch(0.53 0.02 260)"
  destructive: "oklch(0.6 0.18 20)"
  border: "oklch(0.9 0.02 260)"
  input: "oklch(0.63 0.02 260)"
  ring: "oklch(0.485 0.16 150)"
  sidebar: "{colors.background}"
  chart-1: "oklch(0.6 0.16 150)"
  chart-2: "oklch(0.65 0.12 210)"
  chart-3: "oklch(0.6 0.15 260)"
  chart-4: "oklch(0.7 0.15 300)"
  chart-5: "oklch(0.8 0.1 330)"
  gain: "{colors.chart-1}"
  loss: "{colors.chart-2}"
  app-icon-gradient-start: "#34d399"
  app-icon-gradient-end: "#065f46"
typography:
  display:
    fontFamily: "-apple-system, SF Pro Text, SF Pro Display, Geist, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "-apple-system, SF Pro Text, SF Pro Display, Geist, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0"
  title:
    fontFamily: "-apple-system, SF Pro Text, SF Pro Display, Geist, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.375
    letterSpacing: "0"
  body:
    fontFamily: "-apple-system, SF Pro Text, SF Pro Display, Geist, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0"
  label:
    fontFamily: "-apple-system, SF Pro Text, SF Pro Display, Geist, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "0"
  mono:
    fontFamily: "Geist Mono, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.25
rounded:
  sm: "calc(0.75rem - 4px)"
  md: "calc(0.75rem - 2px)"
  lg: "0.75rem"
  xl: "calc(0.75rem + 4px)"
  2xl: "calc(0.75rem + 8px)"
  full: "9999px"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1rem"
  xl: "1.5rem"
  2xl: "2rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.lg}"
    height: "2rem"
    padding: "0 0.625rem"
    typography: "{typography.label}"
  button-outline:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    height: "2rem"
    padding: "0 0.625rem"
    typography: "{typography.label}"
  input-default:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    height: "2rem"
    padding: "0.25rem 0.625rem"
    typography: "{typography.body}"
  section-default:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    rounded: "0"
    padding: "1rem 0"
  badge-default:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    rounded: "0"
    padding: "0"
    typography: "{typography.label}"
---

# Design System: astt

## 1. Overview

**Creative North Star: "The Private Balance Sheet"**

astt records what someone owns and owes, and how that changes over months and years. It is not a bookkeeping app for single transactions. The home page therefore reads like a balance sheet: assets, less debts, equals net worth, then the trend that led there, then every account that adds up to the same total.

Structure comes from rules, alignment and type weight, the way a printed statement does it, not from boxes. On the phone the app keeps native iOS manners; on the desktop it becomes denser and more keyboard-friendly.

The system rejects generic fintech navy-and-gold dashboards, crypto-neon trading terminals, decorative SaaS glassmorphism, the same rounded card repeated for every module, spreadsheet-like clutter on mobile, and web dialogs that break the installed-app illusion.

**Key Characteristics:**

- Conclusion and total first, then what they are made of.
- Sections divided by rules on one flat canvas.
- Tabular, right-aligned numbers; one emphasis per row.
- Native mobile patterns: large titles, floating tab bar, bottom sheets, swipe actions, haptics, safe areas.
- Dense but legible desktop patterns: collapsible sidebar, command palette, keyboard shortcuts, compact mode.
- Motion with purpose: pull feedback, route direction, theme reveal, skeleton loading, chart crosshair state.

### Two Looks

Settings offers a Style switch. It changes the look only: layout, content and order are the same in both.

- **Plain** (default): this document. No attribute on `<html>`.
- **Classic**: the earlier cards, shadows, ambient gradients, net-worth mesh and saturated dark palette, under `data-look="classic"`. An inline script restores it before first paint.

Design for Plain first. Use the `classic:` variant for the few utilities that differ, `list-panel` for a table or list of rows, and `px-(--inset)` for padding that only exists inside a box. Never use a look to add, remove or move content.

## 2. Colors

The default palette is a near-neutral field with green as the active voice and a chart spectrum reserved for data. Additional schemas are available from Settings: Anthropic, Ocean, Violet, Amber, and Rose. Each schema retints the same semantic roles rather than adding separate market-convention toggles.

### Primary

- **Schema Primary**: Used for the one primary action on a page, chart series 1, progress, focus rings, and default gain styling. Its role is signal, not decoration. The net-worth trend is `--foreground`, not primary.

### Secondary

- **Quiet Slate Wash**: Used for secondary controls and hover states.

### Tertiary

- **Analysis Spectrum**: Chart tokens 1-9 support allocation, currency, category, attribution, heatmap, and history charts. These colors belong inside visualization and status contexts, not general page chrome.

### Neutral

- **Paper Background**: The light base, almost white with a cool blue tint, used for the main page canvas and the sidebar. It is a single color with no gradient.
- **Ink Foreground**: The default text color, a cool near-black tuned away from pure black.
- **Card Plane**: The top surface for dialogs, popovers, sheets, and Classic cards.
- **Rule** (`--rule`): The strong line that opens a section or closes a total. Softer than the text, stronger than a hairline.
- **Hairline Border**: The structural divider between rows, and the edge of the sidebar and sticky headers.
- **Control Stroke** (`--input`): The boundary of fields, selects, outline buttons, and slider tracks. It keeps at least 3:1 on background, card, popover, and muted in every schema and both themes. Never use it for dividers or as a fill; quiet field tints come from `--secondary` and `--muted`.
- **Muted Text**: Secondary labels, timestamps, hints, placeholders, and helper copy.

### Dark

Every schema shares one near-neutral charcoal: background `oklch(0.205 0.004 160)`, foreground `oklch(0.945 0.003 160)`, muted text `oklch(0.72 0.008 160)`, hairline `oklch(0.32 0.006 160)`, rule `oklch(0.63 0.008 160)`. The schema changes only `--primary`, `--ring` and the chart tokens, at chroma 0.11 or less. The iOS launch image and the browser theme color use the same background (`#161816` in `src/lib/ios-startup.ts`); run `pnpm generate:ios-startup` after changing it.

### Semantic Direction

- `--warning` marks caution (stale prices, unpriced holdings, the demo banner). It is not a direction and not an error.

- `--gain` and `--loss` are semantic tokens controlled by the active color schema. Do not add Taiwan/US red-up or green-up switches.
- `--gain` always follows the schema identity (`--chart-1`). `--loss` defaults to `--chart-2`, but a schema whose `chart-1`/`chart-2` hues sit too close (Ocean, Violet, Amber, Rose all started within ~20–40°) overrides `--loss` with a distinct counter-hue so direction stays legible. Keep loss off the red/green axis (cool, non-locale) rather than forcing a red down-color.
- Positive and negative states must remain visually distinct through color, icon direction, labels, and context. The diverging history heatmap (gain and loss tiles in one grid) is the binding constraint: any new schema must keep gain↔loss separated there.
- In the analysis charts only market performance carries `--gain`/`--loss`. Deposits and withdrawals are neutral (`--muted-foreground`) and the net line is `--foreground`: chart-2 can be the loss color, and chart-3 sits too close to gain in Ocean, Amber, and Rose.
- App marks use `--app-icon-gradient-start` and `--app-icon-gradient-end`, a fixed emerald gradient shared across all color schemas and both themes.

### Named Rules

**The Schema Is Color Authority Rule.** Color Schema owns primary, chart, and gain/loss colors. Do not create separate color preferences for direction or icons. The Style switch chooses how surfaces are drawn, not their hue.

**The Chart Color Boundary Rule.** High-chroma spectrum colors belong in charts and semantic status only. Product chrome stays neutral.

**The No Pure Extremes Rule.** Do not introduce pure black or pure white; every neutral is tinted through the system tokens.

## 3. Typography

**Display Font:** system-first sans (`-apple-system`, `SF Pro Text`, `SF Pro Display`) with Geist and system fallbacks.
**Body Font:** the same system-first sans stack.
**Label/Mono Font:** Geist Mono, `ui-monospace`, SF Mono, Menlo, monospace.

**Character:** Native, compact, and numerical. The type system should disappear into the task, with emphasis coming from weight, spacing, and tabular alignment rather than decorative type.

### Hierarchy

- **Display** (700, 2.25rem, 1.1): Mobile large titles and the largest net-worth value. Use sparingly.
- **Headline** (700, 1.875rem, 1.2): Page titles and major section openings on desktop.
- **Title** (600, 1rem, 1.375): Section titles, dialog titles, total rows, and component headers.
- **Body** (400, 1rem, 1.5): Default reading text, form input text, descriptions, and table content. Cap prose around 65-75 characters.
- **Label** (500, 0.875rem, 1.25): Buttons, nav labels, helper labels, chips, and compact UI captions.
- **Mono** (500, 0.875rem, 1.25): Keyboard hints, tickers, and technical values. Money and currency codes use the sans with tabular numbers.

### Named Rules

**The Tabular Money Rule.** Financial values must use stable width behavior where possible, especially in animated counts, tables, histories, and summaries.

**The Plain Label Rule.** Labels are sentence case at normal tracking. No small uppercase kickers with wide letter-spacing, no icon beside a title, and no subtitle unless the number could be misread without it.

**The Native Scale Rule.** Do not add display fonts or fluid marketing typography inside product surfaces. Use the system sans stack and fixed product sizes.

**The Public Surface Exception.** The landing page served at `/` for anonymous visitors is a public surface, not a product surface. It may carry pitch copy, product screenshots, deployment snippets, and marketing section rhythm. It still uses the system sans stack, fixed product sizes, and system tokens — the exception covers page purpose, not new typography or color. Everything behind sign-in, `/login` included, stays under the Native Scale Rule.

## 4. Elevation

The page is flat. Lines separate content; only things that float above the page have a shadow.

### Lines

- **2px `--rule`**: opens a section, table or list.
- **1px `--border`**: separates rows, and repeated items such as watchlist stocks or goals.
- **1px `--rule`**: closes a subtotal.
- **3px double `--rule`**: net worth only, on the headline and at the foot of the account table.

### Shadow Vocabulary

- **Overlays**: Popovers, menus, dialogs and sheets.
- **Mobile Dock** (`0 8px 24px -8px rgba(0,0,0,0.3)`): Floating bottom navigation, stronger in dark mode.
- **App Icon Shadow**: Preserve existing `drop-shadow-lg` and dark-mode SVG shadow treatment.
- **Classic only**: resting card shadow, hover lift on goal cards, and the net-worth mesh.

### Named Rules

**The Line Before Surface Rule.** Use spacing and a line before a background, and a background before a shadow. Shadows belong to overlays and floating navigation.

**The No Decorative Glass Rule.** Blur is allowed for sticky or fixed overlays where content passes underneath. Do not use decorative glass cards as a default surface.

## 5. Components

### Buttons

Buttons are compact, native, and stateful rather than ornamental.

- **Shape:** Soft rectangle, usually `rounded-lg` (`0.75rem`) with smaller compact variants clamped to 10-12px.
- **Primary:** Schema primary background with primary foreground, `h-8`, `px-2.5`, medium label text.
- **Hover / Focus:** Hover darkens through opacity. Focus uses a 3px ring at `ring/50`. Active press translates down by 1px where the control is not a popup trigger.
- **Secondary / Ghost / Destructive:** Secondary uses muted fill; outline uses background plus the control stroke; ghost is fill-free until hover; destructive is a controlled negative tint, not a fully saturated block.

### Touch Targets

Every control takes a 44×44px tap on coarse pointers. Keep small controls visually small with the transparent `touch-target` hit area when nothing else to tap lies within it; otherwise make the control itself taller (`mobileTouch`, `pointer-coarse:`). Desktop sizes do not change.

### Chips and Labels

- **Words, not capsules:** Currency, category, asset type, transaction type and change are plain text.
- **Ranges and units:** Text buttons with the current one in bold over a 2px underline.
- **Pills** are for filters the user can remove, and the active tab of the mobile dock.

### Sections

A section is a rule, a title, and rows. `Card` draws it: in Plain it has a 2px rule on top and no border, radius, background, shadow or side padding.

- **Once per page:** Show a number or a view once. When another page holds the full version, link to it instead of repeating a small one. The activity calendar lives on History and the treemap on Accounts.
- **Lists over charts for a few parts:** Allocation, currency exposure and concentration are ranked rows with a share. Keep charts for change over time or many parts.
- **Rows:** Label left, amounts right with tabular numbers. Debts and their totals are negative.
- **Nesting:** Never a box inside a section. Use spacing or a hairline.

### Net Worth

Total assets, total debts and net worth are three rows of one statement, with the net worth largest and closed by a double rule. The change since the last snapshot sits below it. The desktop pairs it with a large trend chart: a `--foreground` line with no fill, horizontal gridlines and level labels.

The account table repeats the same arithmetic with every account, its change over the past 90 days and its share, and ends on the same net worth. When the history is shorter than 90 days, leave the change column out rather than show a partial period.

### App Icon / Favicon

The app mark is a rounded square with a diagonal gradient and white chart-arrow glyph. Preserve the original shape, radius, white stroke, and shadow treatment. Keep the gradient from `#34d399` to `#065f46` on the launch screen, header, sidebar, and landing page. Use the static green favicon from `src/app/icon.svg` so it matches the installed app icon.

### Inputs / Fields

Fields should feel native and low-friction for financial entry.

- **Style:** 32px height, rounded-lg, border-input stroke, transparent or lightly tinted background, 10px horizontal padding.
- **Focus:** Border shifts to ring color with a 3px translucent focus ring.
- **Error / Disabled:** Errors use destructive border plus translucent destructive ring; disabled fields reduce opacity and use a muted tint.
- **Slider:** 6px track in the control stroke, filled with primary up to an 18px primary thumb; 44px touch height on coarse pointers.

### Navigation

Navigation changes shape by device but keeps the same icons and order.

- **Desktop Sidebar:** 256px expanded or 72px collapsed, on the page background behind a hairline. Mark the current page with bold full-strength text and icon; other rows stay muted. No tint, border or shadow.
- **Mobile Header:** Safe-area aware, large-title synchronized, with logo fading away as the page title collapses.
- **Mobile Tab Bar:** Floating full-pill dock modeled on Facebook's iOS tab bar: 49px tall, 12px side gutters, max-width 28rem, opaque surface. It sits `--mobile-dock-offset` above the screen bottom — sinking 12px into the home-indicator safe area (22px on a notched iPhone) and keeping 12px where there is none. Icon-only, five items only. Active item uses a primary icon and a primary tint pill inset 6px/5px within its full-height tap cell; inactive icons stay muted until hover/tap. Without visible labels, each tab's name ships as its `aria-label`.
- **Command Entry:** The desktop sidebar uses a flat search row with a platform-specific monospace keyboard hint.

### Dialogs / Sheets

Dialogs use popover surfaces, rounded-xl corners, thin rings, and compact text. On mobile, task forms should prefer bottom sheets so the installed app illusion remains intact.

### Charts

Charts should be quiet until touched. Use schema chart tokens for all series. Draw horizontal gridlines only, keep axis labels level, and drop labels that do not fit instead of angling them. Crosshair, ranges, and sticky value callouts must prioritize readability over decorative animation. Heatmaps and trend states should use semantic gain/loss tokens with iconography or labels when direction matters. Text on a colored tile takes a near-black or near-white ink from the tile's own color and keeps 4.5:1; never fade it with opacity.

## 6. Do's and Don'ts

### Do:

- **Do** use the system token vocabulary from `src/app/globals.css` for colors, radius, motion, schema variants, and theme variants.
- **Do** keep accent color rare and meaningful: action, selection, positive movement, primary chart series, or current schema identity.
- **Do** preserve native mobile behavior: large titles, bottom tab bar, bottom sheets, swipe actions, haptics, safe areas, and pull-to-refresh.
- **Do** use tabular numbers and stable width containers for money, percentages, and chart callouts.
- **Do** provide hover, focus-visible, active, disabled, loading, error, empty, compact, privacy, dark, and reduced-motion states for product components.
- **Do** keep chart palettes distinct and role-based. Data can be colorful; chrome should stay restrained.
- **Do** treat Color Schema as the only color customization surface.
- **Do** check both looks, both themes and every schema when changing a shared surface.

### Don't:

- **Don't** make this a generic fintech navy-and-gold dashboard.
- **Don't** make it feel like a crypto-neon trading terminal.
- **Don't** add decorative SaaS glassmorphism. Blur belongs to sticky and fixed overlays only.
- **Don't** introduce spreadsheet-like clutter on mobile. Mobile lists should be grouped, touch-safe, and disclosure-driven.
- **Don't** use web dialogs where a bottom sheet is expected on mobile.
- **Don't** use side-stripe borders, gradient text, hero-metric marketing layouts, or repeated identical icon-card grids in new work.
- **Don't** wrap every module in the same rounded card, or put an icon and a subtitle on a title that is already clear.
- **Don't** add glows, gradients or patterns to a surface. The app mark is the only gradient.
- **Don't** use pure black, pure white, full-saturation inactive states, or color as decoration without a data or state role.
- **Don't** add separate up/down color settings, icon-style variants, or locale-driven direction colors.
