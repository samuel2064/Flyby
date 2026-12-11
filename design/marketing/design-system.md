# Flyby design system (handoff doc)

Source of truth in code: `packages/web/tailwind.config.cjs` (brand ramp) and
`packages/web/src/index.css`. This doc is the design-side reference for
marketing assets and future screens.

## Color tokens

| Token | Hex | Use |
| --- | --- | --- |
| brand-50 | #eef7ff | subtle backgrounds |
| brand-100 | #d9edff | hover/secondary surfaces |
| brand-500 | #0b72d9 | primary actions, links (AA on white) |
| brand-600 | #0a63bd | primary hover |
| brand-700 | #0d539c | pressed / dark accents |
| brand-900 | #0f3a66 | headlines on light, dark surfaces |

Wait-severity colors per `design/TIR-368-design.md` (wait-color thresholds).
Never use sky #0ea5e9 for text or fills with white labels.

## Typography

- Font stack: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif.
- Display: 28-32px semibold, brand-900 on light, white on dark.
- Body: 14-16px, slate-700/slate-500 on white.
- Minimum body text on colored surfaces: 14px semibold, white.

## Spacing and shape

- Spacing scale: 4px base (4/8/12/16/24/32).
- Corner radius: cards 12px (rounded-xl), dialogs 24px (rounded-3xl), buttons 12px.
- Touch targets: >= 44px height everywhere (h-12 = 48px used in-app).

## Components

- Buttons: primary = brand-500 bg, white label, h-12, rounded-xl; focus ring 2px.
- Cards: white bg, slate-200 border, rounded-xl, 16px padding.
- Badges: uppercase 11px semibold, severity color bg with AA-safe text.
- Dialog/sheet: bottom sheet on mobile, centered modal >= sm, Escape to close,
  focus trap, focus return on close.

## Accessibility rules (non-negotiable)

- Contrast >= 4.5:1 for text; >= 3:1 for large text and UI components.
- No nested interactive elements; every Tab stop shows a visible focus ring.
- Dialogs: role="dialog" aria-modal, labelled title, Escape closes.
- Live regions: aria-live="polite" for status, role="alert" for errors.
