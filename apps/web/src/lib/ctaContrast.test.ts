import { describe, expect, it } from 'vitest'
import { contrastRatio, hexToRgb } from './contrast'

// TIR-1957: fading a brand-filled button with `opacity` fades the white
// label with it. On the deployed production app the deploy tree
// (apps/web, served from `main`) measured the disabled `Submit report` and
// `Install` labels at 2.49:1 - under the WCAG AA 4.5:1 floor - because the
// disabled state faded the label and the fill together.
//
// The fix paints an explicit disabled surface and label colour instead of
// fading the whole control, so the disabled label measures 6.97:1
// (slate-700 on slate-300).
//
// The assertions read the real palette out of the Tailwind config, so
// changing a shade in tailwind.config.js breaks this test instead of
// silently shipping a CTA that cannot be read.

import tailwindConfigSource from '../../tailwind.config.js?raw'
import installPromptSource from '../components/InstallPrompt.tsx?raw'
import reportSheetSource from '../components/ReportSheet.tsx?raw'

// Every shipped source file, so the guard covers the whole deploy tree
// rather than the two components the defect was found in.
const SOURCES = import.meta.glob('../**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

// The brand palette is read out of the Tailwind config so changing a shade
// breaks this test instead of silently shipping a CTA that cannot be read.
const brandShade = (shade: number): string => {
  const m = new RegExp(`${shade}:\\s*'(#[0-9a-fA-F]{6})'`).exec(tailwindConfigSource)
  if (!m) throw new Error(`brand-${shade} not found in tailwind.config.js`)
  return m[1]
}

const brand = {
  500: brandShade(500),
  600: brandShade(600),
}

// Default Tailwind slate palette (tailwind.config.js only overrides `brand`).
const slate = {
  300: '#cbd5e1',
  700: '#334155',
}

// The page the deploy tree paints its CTAs on (apps/web/index.html:
// `body class="bg-slate-50"`).
const page = '#f8fafc'

// `opacity` on a control fades the whole layer: the white label and the
// brand fill together, both composited over the page behind them. This
// reproduces the rendered pixels, which is what the audit measured.
const composite = (fg: string, alpha: number, bg: string): string => {
  const f = hexToRgb(fg)
  const b = hexToRgb(bg)
  const mix = f.map((c, i) => c * alpha + b[i] * (1 - alpha))
  return `#${mix.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
}

// The defect class, not a single instance: `opacity` on a control fades the
// label as well as the fill. Nothing in apps/web may use it on a control.
// Built from parts so this test file does not ship the utility it bans.
const OPACITY_FADE = new RegExp(`(?:hover|disabled):opacity-\\d`)

const DISABLED_SURFACE = 'disabled:bg-slate-300'
const DISABLED_LABEL = 'disabled:text-slate-700'

describe('TIR-1957: no control fades its own label', () => {
  it('uses no opacity fade on any hover or disabled control', () => {
    const offenders = Object.entries(SOURCES)
      .filter(([, source]) => OPACITY_FADE.test(source))
      .map(([file]) => file)

    expect(offenders).toEqual([])
  })

  it('paints an explicit disabled surface and label colour on the report sheet submit', () => {
    expect(reportSheetSource).toContain(DISABLED_SURFACE)
    expect(reportSheetSource).toContain(DISABLED_LABEL)
  })

  it('paints an explicit disabled surface and label colour on the install button', () => {
    expect(installPromptSource).toContain(DISABLED_SURFACE)
    expect(installPromptSource).toContain(DISABLED_LABEL)
  })
})

describe('TIR-1957: disabled CTAs keep their label readable', () => {
  it('the disabled label clears 4.5:1 against the disabled fill', () => {
    expect(contrastRatio(slate[700], slate[300])).toBeGreaterThanOrEqual(4.5)
  })

  it('the enabled label still clears 4.5:1 on the brand fill', () => {
    // #ffffff on brand-500 (#0b72d9) = 4.75:1.
    expect(contrastRatio('#ffffff', brand[500])).toBeGreaterThanOrEqual(4.5)
  })

  it('the hovered label still clears 4.5:1 on the brand hover fill', () => {
    // #ffffff on brand-600 (#0a63bd) = 5.94:1.
    expect(contrastRatio('#ffffff', brand[600])).toBeGreaterThanOrEqual(4.5)
  })

  it('the faded label it replaces did not clear the floor', () => {
    // The disabled state used to fade the label and the fill together over
    // the page behind them. Composited, that is what the deployed app
    // rendered: the audit measured 2.49:1 on production, under the 4.5:1
    // floor.
    const fadedFill = composite(brand[500], 0.6, page)
    const fadedLabel = composite('#ffffff', 0.6, fadedFill)

    expect(contrastRatio(fadedLabel, fadedFill)).toBeLessThan(4.5)
    expect(contrastRatio(slate[700], slate[300])).toBeGreaterThan(
      contrastRatio(fadedLabel, fadedFill),
    )
  })
})
