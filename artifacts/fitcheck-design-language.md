# Fitcheck design language

**Every Fitcheck screen, page, email and component follows this spec.** The source of truth is the live site [fitcheck-india.vercel.app](https://fitcheck-india.vercel.app/). Its code is `site/index.html` (the live HTML matched this file byte for byte on 23 Dec 2026). In-app controls come from the collection app, `collect/app/globals.css` and `collect/app/icons.tsx`. The shared tokens are in `app/globals.css`. When this document and those files disagree, the files win.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f7f7f5` | Page background, warm off-white. Also `theme-color`. |
| `--surface` | `#ffffff` | Inputs, lists, cards, secondary buttons |
| `--ink` | `#111316` | Headlines, body text, active segmented control |
| `--ink-2` | `#3d4148` | Lede and paragraph text |
| `--muted` | `#6c717a` | Kickers, captions, sources, footers |
| `--line` / `--line-strong` | `#e5e4e0` / `#d3d2cd` | Hairline rules / input borders |
| `--chip` | `#ecebe7` | Chips, segmented track, step circles |
| `--accent` | `#13294b` | Navy. Wordmark, primary button, focus ring, selected state |
| `--accent-soft` | `#e9eef5` | Icon tiles, selected-state tint |
| `--tape` | `#d2462a` | Tape-measure line on the body, step numbers `01`, "Now" on the roadmap. Never a button colour. |
| `--ok` / `--ok-soft` | `#1d7a52` / `#e4f3eb` | Success |
| `--warn` / `--warn-soft` | `#a8361b` / `#fbece6` | Errors and retake reasons |
| `--status` | `#e0a43a` | Amber "In development" dot |
| Camera | `#000` chrome, `--rec #ff3b30`, `--turn #5fd3a5`, hint dot `#ffc45c` | Recorder only |

Radii: 10px (small), 14px (buttons, inputs, lists), 18–20px (large panels), 99px (chips and pills). Spacing: 4px base (4, 8, 12, 16, 20, 24, 32, 40). Shadows are rare and soft: `0 1px 2px rgba(0,0,0,.04), 0 12px 32px rgba(0,0,0,.05)`. Motion: `cubic-bezier(0.2, 0.8, 0.2, 1)`, 0.2–0.32s, with a 6px rise for screen entry. Honour `prefers-reduced-motion`.

## Type

One family: the system stack, `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`. No display or web fonts. Kerning on. Use `tabular-nums` for every number.

| Role | Spec |
|---|---|
| Wordmark | `FITCHECK`, 13–15px, 700, uppercase, `0.08em` tracking, `--accent` |
| Marketing h1 | `clamp(40px, 6.4vw, 68px)`, line-height 1.02, `-0.035em`, 700 |
| App hero title | `clamp(32px, 9vw, 40px)`, 1.08, `-0.03em`, 700 |
| App screen title | 28px, 1.15, `-0.022em`, 700 |
| Section h2 | `clamp(28px, 3.6vw, 40px)`, 1.1, `-0.025em`, `text-wrap: balance` |
| Kicker | 13px, 700, uppercase, `0.08em`, `--muted` |
| Lede | 18–20px web, 16px app, `--ink-2` or `--muted`, max 30–46ch |
| Body | 17px/1.5 web, 16px/1.45 app |
| Caption, source | 13–13.5px, `--muted` |

## Components

- **Header:** a 56–64px bar with the wordmark on the left and a status line on the right (an amber dot plus "In development" or "Research preview").
- **Chips:** 14px text, 6×12px padding, `--chip` background, `--ink-2` text, pill radius.
- **Buttons:** full width, 54px high, 14px radius, 16.5px weight 600. Primary uses `--accent` with white text. Secondary uses `--surface` with a hairline border and ink text. Press scales to 0.985. Each screen has one primary action.
- **Segmented control:** a `--chip` track. The active segment is white with a soft shadow in the app, or `--ink` with white text in the site's hero pill.
- **Inputs:** 54px high, 14px radius, `--line-strong` border, 17px text. Focus uses an `--accent` border and a 4px ring at 10% navy. Units such as `cm` sit inside the field, on the right.
- **Lists and summaries:** a white surface with a hairline border and 14px radius. Rows have hairline dividers, a muted `dt`, and a 600-weight tabular `dd`. On web pages, use bare hairline rows without a box.
- **Numbered steps:** 26–32px circles. In the app they are ink with white numbers and joined by a vertical hairline. On the site they use `--chip`.
- **Big numbers:** tabular and tight, with a 2px ink rule above.
- **Icons:** one line set on a 24px grid, 1.75 stroke, round caps (`collect/app/icons.tsx`). Never mix icon sets or use emoji.
- **Camera:** full-screen black. A blurred dark pill at the top carries a status dot and the hint. White corner brackets are labelled HEAD and FEET. A white ring surrounds the red shutter. A green turn dial or progress bar tracks the turn. Instructions are large, bold and white. On the review sheet, Retake uses the quiet dark style and the main action is white.
- **3D body:** a white mannequin on a white radial glow, with the `--tape` line marking the measurement site. Use it wherever the UI explains where a measurement is taken.
- **Errors and notices:** `--warn-soft` boxes with `--warn` text, plus one plain reason and the fix.

## Voice

Copy is short, concrete and honest. Use plain verbs, sentence case and numbers with units and sources. Say what the shopper should do next ("Step back. Your feet are cut off"). Do not use hype, exclamation marks, emoji or unsupported claims. Label simulation results as simulation and research results as research.

## Do not

- Introduce a palette, gradient mesh, glassmorphism, display font, serif or Avenir. The old prototype tokens (`--paper`, `--selvedge`, `--signal`, `--mint`) survive only as aliases mapped to the tokens above.
- Put `--tape` on buttons or large fills.
- Box every element in a card. Use hairlines and whitespace first.
- Use colour as the only signal. Pair it with text or an icon.
