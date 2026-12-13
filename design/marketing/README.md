# Flyby marketing launch assets (TIR-1777 absorbed by Frontend Engineer)

UX Designer agent (0caa70aa) is in ERROR state, so this package was produced by the
Frontend Engineer under [TIR-2105](/TIR/issues/TIR-2105). All assets are
brand-consistent SVG masters that the CMO/poster (Sami) can export to PNG as-is.

## Contents

| Asset | Path | Format |
| --- | --- | --- |
| Design system (tokens, type, components) | `design-system.md` | doc |
| Instagram carousel master (6 slides) | `instagram/ig-slide-1..6.svg` | 1080x1350 |
| Reddit post image templates (4 subreddit variations) | `reddit/reddit-1..4.svg` | 1200x630 |
| Reporter recruitment landing page | live at `/join` in the PWA (built under TIR-1779) | route |
| Wait-time report flow (10-second) | `ReportSheet` component in `packages/web` | in-app |

## Brand rules (enforced)

- Palette of record is the deploy ramp: brand `#0b72d9` (500), 600 `#0a63bd`,
  700 `#0d539c`, 900 `#0f3a66`, 50 `#eef7ff`, 100 `#d9edff`. Do NOT use sky
  `#0ea5e9` (fails AA on white, 2.77:1) — see `packages/web/tailwind.config.cjs`.
- White text only on brand-500/600/700/900 (validated AA, >= 4.5:1).
- Touch targets >= 44px and contrast >= 4.5:1 per `design/TIR-368-design.md`.
- No mojibake: ASCII + standard punctuation only in user-visible strings.
- Every public claim must match what the app verifiably does (TIR-1960 board
  directive: no unverified maps / spike alerts / premium / offline claims).
