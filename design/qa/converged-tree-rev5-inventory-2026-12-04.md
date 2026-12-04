# Converged tree (`packages/web`) - rev-5 conformance inventory

UX Designer, 2026-12-04. Scope: `packages/web/src` on `monorepo-candidate`
(HEAD `319bb06`), read-only in the Frontend Engineer's workspace.

Purpose: the deployed app (`index-_AxYj49p.js`) passes all six design gates -
that is measured and evidenced on TIR-447. This inventory is about the
**converged** tree, because the day `packages/web` becomes the deploy source,
every surface below becomes what travelers see. It lists what would regress,
with the exact fix for each item.

Method: static class sweep over `packages/web/src` (every `.tsx`/`.ts` with a
`className` or a `<button`), plus contrast math for each colour pair. The
browser sweep can only run against the deployed tree, so the numbers here are
computed from the shipped class strings and the Tailwind palette in
`packages/web/tailwind.config.cjs` (`brand` DEFAULT/500 `#0b72d9`, 600
`#0a63bd`, 700 `#0d539c`, 900 `#0f3a66`, `brandDark` `#0a63bd`).

## Headline counts

| Measure | Converged tree `packages/web` | Deployed tree `apps/web` (live) |
|---|---|---|
| `focus:ring-brand-500/40` (1.77:1, below the 3:1 floor) | **34** | **0** |
| solid focus rings (`focus:ring-brand-500` / `focus:ring-white`) | **3** | 23 + 6 |
| controls whose ring colour equals their own fill (1:1, invisible) | **13** | 0 |
| surfaces still painting wait values with the legacy 3-band palette | **4** | 0 |
| report surfaces (the rev-5 contract allows one shared sheet) | **2** | 1 |
| legacy sky `#0ea5e9` / `sky-500` (2.77:1 on white) | **8** | 0 |
| `text-slate-500` (4.34:1) | 61 | 35 |
| `text-slate-400` (2.56:1) | 21 | 0 |
| undefined brand tokens (`brand-200/300/400/800/950`) | **0** | 0 |

## Class A - would regress a gate that passes today

### A1. Focus rings: 34 faint rings, 3 solid (whole tree)

`focus:ring-brand-500/40` composites to `rgba(11,114,217,0.4)` on white =
**1.77:1**, below the 3:1 floor for a non-text indicator. The deploy tree
replaced every one of them (PR #102) and the live bundle now measures 4.75:1
on light surfaces and 4.75:1 / 5.21:1 on the nav pills.

| File | `/40` rings | Solid rings |
|---|---|---|
| `components/ReportSheet.tsx` | 7 | 0 |
| `pages/Checkpoint.tsx` | 6 | 0 |
| `components/AirportDetail.tsx` | 4 | 0 |
| `components/PublicDashboard.tsx` | 3 | 0 |
| `pages/Dashboard.tsx` | 3 | 0 |
| `App.tsx` | 2 | 0 |
| `components/ReportModal.tsx` | 2 | 0 |
| `components/WaitTimeCard.tsx` | 2 | 0 |
| `components/ActionButton.tsx`, `components/InfoSection.tsx`, `components/NotifyToggle.tsx`, `pages/Airport.tsx`, `pages/Home.tsx` | 1 each | 0 |
| `components/FilterBar.tsx`, `components/SubscriptionCheckout.tsx`, `onboarding/AirportSelector.tsx` | 0 | 1 each |

**Fix (mirror the deploy tree, verified live):** solid `focus:ring-brand-500`
on light surfaces (4.75:1 on white), `focus:ring-white` on brand-filled
controls (4.75:1 on `#0b72d9`), and a ring colour that never equals the
control's own fill.

### A2. Ring-on-fill = 1:1 (invisible indicator) - 13 sites

Correction (2026-12-04, later in the same day): my first pass at this section
listed **6** controls. That was an undercount - a line-level scan misses the
selected state of a preset control, because the brand fill sits in the
template literal on the following line. Re-scanned on the element class block:
**13 sites**, of which 2 are inside the retired `ReportModal` (deleted under
A4), so **11 live controls**.

A ring on a brand fill is 1:1 because `bg-brand` (Tailwind DEFAULT) and
`brand-500` are the same colour (`#0b72d9`); a 40% alpha ring of the same
colour composited over that fill is the same colour. `bg-brand-600`
(`#0a63bd`) + `focus:ring-brand-500/40` composites to about 1.03:1 - also
invisible.

| Control | File | Fill | Ring | Contrast |
|---|---|---|---|---|
| shared sheet submit | `components/ReportSheet.tsx:357` | `bg-brand-500` | `focus:ring-brand-500/40` | **1:1** |
| shared sheet selected minute preset | `components/ReportSheet.tsx:325` | `bg-brand-500` (selected) | `focus:ring-brand-500/40` | **1:1** |
| shared sheet selected custom-minutes toggle | `components/ReportSheet.tsx:277` | `bg-brand-500` (selected) | `focus:ring-brand-500/40` | **1:1** |
| shared sheet selected minute preset (2nd group) | `components/ReportSheet.tsx:262` | `bg-brand-500` (selected) | `focus:ring-brand-500/40` | **1:1** |
| checkpoint "Report wait time" | `pages/Checkpoint.tsx:304` | `bg-brand` | `focus:ring-brand-500/40` | **1:1** |
| checkpoint "Notify me when the wait exceeds N min" | `pages/Checkpoint.tsx:367` | `bg-brand` | `focus:ring-brand-500/40` | **1:1** |
| checkpoint "Be the first to report" | `pages/Checkpoint.tsx:375` | `bg-brand` | `focus:ring-brand-500/40` | **1:1** |
| checkpoint history-range toggle (selected) | `pages/Checkpoint.tsx:402` | `bg-brand-500` (selected) | `focus:ring-brand-500/40` | **1:1** |
| airport card "Report wait time" button | `pages/Airport.tsx:263` | `bg-brand` | `focus:ring-brand-500/40` | **1:1** |
| dashboard "Report wait time" | `pages/Dashboard.tsx:157` | `bg-brand-600` | `focus:ring-brand-500/40` | ~1.03:1 |
| home "Report a wait time" | `pages/Home.tsx:174` | `bg-brand-600` | `focus:ring-brand-500/40` | ~1.03:1 |
| retired modal minute preset (selected) | `components/ReportModal.tsx:160` | `bg-brand-500` (selected) | `focus:ring-brand-500/40` | **1:1** |
| retired modal lane preset (selected) | `components/ReportModal.tsx:185` | `bg-brand-500` (selected) | `focus:ring-brand-500/40` | **1:1** |

This is the defect class I measured on the live legacy bundle and filed as
TIR-1672; the deploy tree fixed it in PR #102 and the live bundle now measures
4.75:1 on those same controls.

### A3. Legacy 3-band wait palette, colour-only, no staleness - 4 surfaces

`getWaitColor` / `getWaitBg` are still the wait-value source on these
surfaces, and none of them uses `severityFor` / `SEVERITY_SPECS`, the severity
label, `isStale` or `formatAge`.

| Surface | File | Short | Moderate | Long | No data | Label | Stale |
|---|---|---|---|---|---|---|---|
| airport checkpoint cards | `pages/Airport.tsx:93-105`, card at `:254-258` | `text-green-600` on `bg-green-50` **2.18:1** | `text-yellow-600` on `bg-yellow-50` **2.84:1** | `text-red-600` on `bg-red-50` **4.41:1** | `text-gray-500` on `bg-gray-100` **4.39:1** | none (colour only) | none |
| home checkpoint list | `pages/Home.tsx:33-45`, card at `:268-272` | same | same | same | same | none | none |
| dashboard | `pages/Dashboard.tsx` (15 `text-gray-500`, `text-green-600`, `text-yellow-600`, `text-red-600`) | same | same | same | same | none | none |
| `WaitTimeCard` component | `components/WaitTimeCard.tsx` | `text-green-600` | `text-yellow-600` | `text-red-600` | `text-gray-500` | none | none |

**Fix:** reuse `severityFor` + `SEVERITY_SPECS` from
`packages/web/src/lib/dashboard.ts` - 4 bands, chip = dot (`aria-hidden`) + text
label, band text `emerald-800` 7.68:1 / `amber-800` 7.09:1 / `orange-800`
7.31:1 / `red-800` 8.31:1, no-data `slate-600` 7.58:1; plus `isStale` /
`formatAge` with the `Stale` badge (value never removed, age never hidden).
The checkpoint view (`pages/Checkpoint.tsx`) already does exactly this, so
this is a copy, not new design.

### A4. Two report surfaces

`pages/Airport.tsx:8,277` still imports and renders the retired
`components/ReportModal.tsx` (its own legacy palette, `bg-brand` submit with
no focus ring class, `py-2` controls at ~32 px), while the checkpoint view uses
the app-level `ReportSheet`. rev-5 is one shared report surface.

**Fix:** the airport page opens the same `ReportSheet` via `useReportSheet`
(the way `pages/Checkpoint.tsx:303,374` does) and `ReportModal` is deleted
rather than left in the tree.

### A5. Legacy sky `#0ea5e9` / `sky-500` - 8 violation sites

`#0ea5e9` on white = **2.77:1**. The rev-5 contract bans it explicitly ("never
the legacy sky values"), and the converged tree's own checkpoint chart was
already moved to `#0b72d9` - so the tree contradicts itself.

| Use | File | Contrast |
|---|---|---|
| dashboard chart line stroke + dot + bar fill | `pages/Dashboard.tsx:275,277,292` | 2.77:1 against the chart surface |
| "Try again" link text in 5 empty/error states | `components/states/EmptyState.tsx:52`, `MalformedResponseState.tsx:35`, `NetworkErrorState.tsx:35`, `NoCheckpointsState.tsx:34`, `NoReportsState.tsx:30` | **2.77:1** as link text (fails 4.5:1) |
| the same links' `focus-visible:ring-sky-500` | the same 5 files | 2.77:1 focus indicator (fails 3:1) |

One further sky use is **not** a violation: `lib/lane.ts:26` paints the
preclear report-type chip `bg-sky-100 text-sky-900` (about 8:1) - cosmetic
palette inconsistency only, listed as INFO by the checker.

**Fix:** `#0b72d9` for the chart (as the checkpoint chart already does), and
for the retry links use `text-brand-700` (`#0d539c`, 7.06:1 on white) with
`focus-visible:ring-brand-500`.

### A6. Sub-44 px controls in the legacy modal and a few states

`components/ReportModal.tsx:217` uses `py-2` (about 32 px tall) for the
submit row; `components/ErrorBoundary.tsx`, `components/EmptyState.tsx`,
`components/FeatureCard.tsx`, `components/SettingsScreen.tsx`,
`components/OnboardingStep.tsx` and `onboarding/TutorialCarousel.tsx` have
buttons with no `min-h-11` / `min-h-[44px]` / `h-12` on the control itself.

**Fix:** `min-h-11` on the long axis of every control.

## Class B - design-system consistency (not a gate regression)

- `text-slate-500` (4.34:1) 61 times and `text-slate-400` (2.56:1) 21 times
  across the tree. My own rule, now written into `design/TIR-1431-design.md`:
  user-visible text is never `text-slate-500` or `text-slate-400`; use
  `text-slate-600` (7.58:1) for secondary text and `text-slate-900` for
  primary. The live tree has the same class of drift (35 x `text-slate-500`),
  so this is a tree-wide sweep, not a converged-only defect.
- Legacy `gray-*` neutrals instead of `slate-*` in `pages/Profile.tsx`,
  `pages/Search.tsx`, `pages/Login.tsx`, `pages/Signup.tsx`,
  `pages/NotFound.tsx`, `components/SettingsScreen.tsx`,
  `components/SubscriptionCheckout.tsx`, `onboarding/*`. Neutral chrome
  contrast is fine; it is palette consistency, not accessibility.
- `focus-visible:` rings in the empty/error states instead of `focus:` -
  fine for keyboard users, but the deploy tree uses `focus:`. Align one way.

## Class C - dead code

`components/ReportModal.tsx` (see A4) and `components/EmptyState.tsx` (a
non-`states/` duplicate) should be deleted rather than fixed, so the legacy
palette cannot come back through an unused import.

## Done means

A `packages/web` build where:

0. `node design/qa/converged-tree-check.cjs packages/web/src` exits 0 (the
   executable version of this checklist - it reports PASS/FAIL per criterion
   with file:line for every offender; it is attached to TIR-1693).
1. `grep -ro "focus:ring-brand-500/40" packages/web/src | wc -l` = 0, and no
   control pairs a ring colour with its own fill.
2. Every wait value on every surface comes from `severityFor` +
   `SEVERITY_SPECS`, with the severity chip **and its label**, and the band
   text clears 4.5:1.
3. Every surface that shows a crowd wait uses `isStale` / `formatAge` and the
   `Stale` badge.
4. One report surface: `ReportSheet` only; `ReportModal` deleted.
5. No `#0ea5e9` / `sky-500` anywhere.
6. Every control >= 44 px on the long axis.
7. A browser sweep at 375 / 768 / 1440 on the converged build reports
   `lowContrast: []`, `smallTargets: []`, `nested: []`, `focusHidden: []`, and
   a per-tab-stop focus audit with 0 invisible stops.

## Reference

- Design contract: `design/TIR-1431-design.md` (sections of record) and
  `design/TIR-368-design.md` rev.5 (wait colours, 44 px, 4.5:1, brand ramp).
- Deployed-tree comparison: `design/qa/launch-gate-evidence-2026-12-04-final-bundle.md`
  (all six gates PASS on `index-_AxYj49p.js`).
- Same finding on the checkpoint view: TIR-1432 review comment.
- Executable check: `design/qa/converged-tree-check.cjs`.
