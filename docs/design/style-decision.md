# Timebox style decision

## v3: "Night" (current)

Chosen after the user found v2 too busy and asked for "a better, dark and cool theme" with fewer words.
References: ui-ux-pro-max (Minimalism / Swiss style, calm productivity), 21st dark dashboard sidebars
and event calendars, NN/g on cutting form fields and progressive disclosure.

- **Feel:** near-black blue-gray surfaces (`night-950` #0b0e14 page, `night-900`/`800` cards), soft
  frost text, one periwinkle accent (`iris-400` #8da0ff dark, `iris-600` #4a5fd8 light). Thin borders
  instead of shadows separate surfaces, so dialogs never melt into the page.
- **Type:** Inter only. The serif is gone (`--font-serif` points at Inter).
- **Calm rules:** one primary button per screen; labels of one or two words; hints go in `title`
  tooltips, not under fields; rarely used fields go under *More options*; no status that repeats what
  another element already says.
- **Light theme:** a cool mist palette with the same structure, picked in Settings.
- **Contrast:** checked by `tools/e2e/test_contrast.py` (15 pairs, all ≥ 4.5:1 for text).

## v2: "Paper Planner" (replaced)

Chosen by the user from four directions (ui-ux-pro-max design-system search + theme-factory palettes):
a warm paper planner instead of the v1 generic slate/blue look.

- **Feel:** cream paper, green-black ink, fern-green accent, marigold for "now" and today. The calendar
  is a raised page (rounded card, soft shadow) on the paper background; blocks are rounded "stickers"
  with a 4 px category tab.
- **Type:** Fraunces (serif, titles, dates, numbers in tiles) + Inter (UI and body), both bundled in
  `assets/fonts` (OFL) so the app stays offline and makes no third-party requests.
- **Calmer:** 15-min grid lines at 60 % of the border color, hour lines at the border color; the inbox
  folds its detail fields until you type a title.
- **Tokens:** `css/tokens.css` (primitives `--paper-*`, `--ink-*`, `--night-*`, `--fern-*`,
  `--marigold-*`, `--terracotta-600`; semantic and component layers unchanged in name).
- **Contrast:** checked by `tools/e2e/test_contrast.py` (WCAG AA on every view, light + dark).

| Token | Light | Dark |
|---|---|---|
| `--bg` | `#f7f4ec` | `#121814` |
| `--surface` | `#fdfcf8` | `#19201b` |
| `--text` | `#1f2a24` | `#f7f4ec` |
| `--text-muted` | `#4b5750` | `#bcb5a8` |
| `--accent` | `#3f6e4e` | `#8fc29b` |
| `--now` / `--highlight` | `#b9780b` | `#f0b54a` |
| `--danger` | `#b3452a` | `#ec8b70` |

## v1 (superseded palette, kept for the category-color reasoning below)

Source: `/ui-ux-pro-max --design-system "productivity calendar planner minimal calm"` with dials
variance 3, motion 2, density 8, plus `--domain color` ("Calendar & Scheduling App") and
`--domain typography` ("Dashboard Data"). No reference site was given, so D0 was skipped.

## Style

**Minimalism / Swiss**, tuned for a dense tool used all day.

- Content first: the time grid is the product. Chrome (topbar, sidebar) is quiet, low contrast
  borders, no shadows except floating layers (dialogs, menus, toasts, focus panel).
- One accent (calendar blue). Color is reserved for categories, so the UI itself stays neutral slate.
- Flat surfaces, 1 px hairlines, sharp-ish radius. No gradients, glass, 3D or decorative motion.
- Icons: inline SVG, 1.5 px stroke, 16/20 px, `currentColor`, `aria-hidden` with a text label or
  `aria-label` on the button. No emoji.

## Palette

Neutrals are Tailwind slate/gray values. Contrast is measured with the WCAG 2 formula
(`docs/design` numbers come from a small script, not estimates).

| Token | Light | Dark | Notes |
|---|---|---|---|
| `--bg` | `#f8fafc` | `#0b1120` | app background, grid gutter |
| `--surface` | `#ffffff` | `#111827` | grid, sidebar, dialogs |
| `--surface-2` | `#f1f5f9` | `#1f2937` | hover rows, inputs, month cells outside month |
| `--text` | `#0f172a` | `#e5e7eb` | 17.9:1 / 14.3:1 on surface |
| `--text-muted` | `#475569` | `#9ca3af` | 7.6:1 / 7.0:1 on surface |
| `--border` | `#e2e8f0` | `#1f2937` | hairlines (decorative, not relied on) |
| `--border-strong` | `#cbd5e1` | `#374151` | inputs, hour lines |
| `--accent` | `#2563eb` | `#60a5fa` | 5.2:1 / 7.0:1 on surface |
| `--on-accent` | `#ffffff` | `#0b1120` | 5.2:1 / 7.4:1 |
| `--danger` | `#dc2626` | `#f87171` | 4.8:1 / 6.4:1 |
| `--success` | `#15803d` | `#4ade80` | |
| `--warning` | `#b45309` | `#fbbf24` | overlap flag |
| `--now` | `#e5484d` | `#f87171` | current-time line |

## Category colors

A category has **one** stored color that must work in both themes. Rule (section 11 of PROMPT.md):
the block background is the color tinted into the surface with `color-mix()` (16 % light, 24 % dark),
block text uses `--text`, and the full color is a 3 px left border plus the swatch.

Targets: swatch vs surface ≥ 3:1 (non-text UI, WCAG 1.4.11) in **both** themes, text on the tint
≥ 4.5:1. That forces mid-luminance hues (relative luminance roughly 0.14 to 0.30).

| Category | slug | color | swatch vs light surface | swatch vs dark surface | text on tint (light) | text on tint (dark) |
|---|---|---|---|---|---|---|
| Internship/SOC | `soc` | `#e5484d` | 3.91 | 4.53 | 14.53 | 11.01 |
| Algorithm Design | `algo` | `#3b82f6` | 3.68 | 4.82 | 14.86 | 10.40 |
| Operating Systems | `os` | `#0d9488` | 3.74 | 4.74 | 14.76 | 10.47 |
| Graph Theory | `graph` | `#8b5cf6` | 4.23 | 4.19 | 14.63 | 10.85 |
| Bioinformatics | `bio` | `#22a046` | 3.40 | 5.22 | 14.96 | 10.24 |
| RL Research | `rl` | `#d97706` | 3.19 | 5.57 | 15.02 | 10.27 |
| Personal | `personal` | `#e0478a` | 3.86 | 4.59 | 14.58 | 10.94 |
| Other | `other` | `#64748b` | 4.76 | 3.73 | 14.65 | 11.01 |

User-picked colors are not validated against this rule; the category manager shows the swatch on
both surfaces so a bad pick is visible.

## Typography

The search suggested Fira Code + Fira Sans ("Dashboard Data"). Vendoring two families adds
weight for little gain, and the app must be offline, so it uses the **system stack** with the same
intent: a neutral sans for labels and **tabular numerals** for every time and number.

- Sans: `system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, "Helvetica Neue", Arial, sans-serif`
- Mono (timer, keys in help overlay): `ui-monospace, "Cascadia Mono", "Ubuntu Mono", Menlo, Consolas, monospace`
- `font-variant-numeric: tabular-nums` on the grid, stats and timer.
- Scale (px): 11 (grid hour labels, block meta), 12 (chips, captions), 13 (block titles, sidebar),
  14 (body, inputs), 16 (dialog titles), 20 (view title). Line height 1.4 for UI, 1.2 for blocks.
  11 px is used only for secondary labels that also have tooltips; body text is 14 px.
- Weights: 400, 500 (labels, block titles), 600 (headings).

## Spacing, size, radius

- 4 px base grid: `--space-1` 4, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32.
- Density 8: controls are 32 px high (28 px compact in the topbar), but hit areas stay ≥ 24 px and
  primary buttons ≥ 32 px (desktop-only tool, pointer input).
- Grid: 20 px per 15 min slot (`--slot-h`), so 80 px per hour. Hour gutter 56 px.
- Sidebar 288 px. Topbar 52 px.
- Radius: 4 (blocks, chips), 6 (buttons, inputs), 10 (dialogs, menus, panels), 999 (pills).

## Elevation

Only floating layers get shadows: `--shadow-1` (menus, toasts), `--shadow-2` (dialogs, focus panel).
Dark theme uses darker, tighter shadows plus a 1 px border, since shadows read poorly on dark.

## Motion

- ≤ 150 ms, `cubic-bezier(.2,0,0,1)` (standard ease-out). Exits 100 ms.
- Only opacity / transform / background-color / border-color. Never width or height.
- Drag ghosts follow the pointer with no transition. Snapping is instant.
- `prefers-reduced-motion: reduce` sets every duration to 0.

## States

- Focus: 2 px `--focus-ring` outline with 2 px offset on every interactive element (`:focus-visible`).
- Hover: `--surface-2` background; never the only cue.
- Selected block: 2 px accent outline.
- Block status: **planned** = tint + left border; **done** = lighter tint (7 % light, 10 % dark) + faded edge + check icon + muted text (no opacity, so text keeps AA);
  **skipped** = diagonal stripes + strikethrough title; **overlap** = warning dashed right edge + `title`
  tooltip "Overlaps with: …".
- Today: accent tint on the day header and column.

## Anti-patterns (avoid)

Complex shadows, 3D, gradients, emoji icons, color-only status (status always has an icon or
pattern too), placeholder-only labels, motion > 150 ms, layout shift when the sidebar toggles
(the sidebar is a fixed-width grid column; toggling it changes only the main column width in one step,
the topbar and grid header never move vertically, and scroll position is kept).
