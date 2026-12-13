// Shared accessibility measurement for the browser sweeps.
//
// The onboarding sweep (scripts/onboarding-a11y-sweep.mjs) and the app sweep
// (scripts/app-a11y-sweep.mjs) have to judge a page the same way, otherwise a
// defect can pass one and fail the other. Everything that decides "is this
// page accessible" lives here: touch-target geometry, composited text
// contrast, label-in-name, and the real Tab traversal.
//
// The measurements are taken from the rendered page - real geometry, real
// composited colours, real keyboard traversal - not inferred from class names.

export const MOJIBAKE = /[ÂÃÂ¢Â¬Â°ÅÆäåæçèéêëìíîïðñòóôõöøùúûüýþÿ]|â€|Ã©|Ã¡|Ã¢|Ã¯|ï¿½|�/

export const PAGE_MEASURE = () => {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/)
    if (!m) return null
    const p = m[1].split(',').map((x) => parseFloat(x.trim()))
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }
  }
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const ratio = (a, b) => {
    const l1 = lum(a)
    const l2 = lum(b)
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  }
  const blend = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  })
  const effectiveBg = (el) => {
    let node = el
    const stack = []
    while (node && node !== document.documentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor)
      if (bg && bg.a > 0) {
        stack.push(bg)
        if (bg.a === 1) break
      }
      node = node.parentElement
    }
    let base = { r: 255, g: 255, b: 255, a: 1 }
    for (let i = stack.length - 1; i >= 0; i -= 1) base = blend(stack[i], base)
    return base
  }
  // `opacity` on an ancestor (or on the element itself) fades everything the
  // element paints - its text and its background - so the effective alpha of
  // both has to be scaled by it before anything is composited.
  const effectiveOpacity = (el) => {
    let node = el
    let o = 1
    while (node && node !== document.documentElement) {
      const v = parseFloat(getComputedStyle(node).opacity)
      if (!Number.isNaN(v)) o *= v
      node = node.parentElement
    }
    return o
  }
  const gradientStops = (el) => {
    const img = getComputedStyle(el).backgroundImage
    if (!img || img === 'none') return []
    return (img.match(/rgba?\([^)]+\)/g) || []).map(parse).filter(Boolean)
  }

  const isVisible = (el) => {
    const r = el.getBoundingClientRect()
    const st = getComputedStyle(el)
    return (
      r.width > 0 &&
      r.height > 0 &&
      st.visibility !== 'hidden' &&
      st.display !== 'none' &&
      Number(st.opacity) > 0
    )
  }

  const labelOf = (el) =>
    (
      el.getAttribute('aria-label') ||
      el.textContent ||
      el.tagName
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60)

  // --- touch targets -----------------------------------------------------
  const interactiveSelector =
    'button, a[href], input, select, textarea, [role="option"], [role="button"], [role="link"], [onclick]'
  const interactive = Array.from(document.querySelectorAll(interactiveSelector))
    .filter(isVisible)
    .map((el) => {
      const r = el.getBoundingClientRect()
      const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true'
      return {
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') || '',
        label: labelOf(el),
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
        disabled,
        small: r.width < 44 || r.height < 44,
        tabbable: el.tabIndex >= 0 && !disabled,
      }
    })

  // --- contrast ----------------------------------------------------------
  const texts = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const raw = (node.textContent || '').trim()
    if (!raw) continue
    const el = node.parentElement
    if (!el || !isVisible(el)) continue
    const st = getComputedStyle(el)
    const fgRaw = parse(st.color)
    if (!fgRaw) continue
    const opacity = effectiveOpacity(el)
    const bg = effectiveBg(el)
    const stops = gradientStops(el)
    // The surface the text sits on: the gradient (faded by the element's own
    // opacity) painted over the page background.
    const surfaces = stops.length
      ? stops.map((s) => blend({ ...s, a: s.a * opacity }, bg))
      : [bg]
    // The text is painted on top of that surface, so it composites against
    // each surface - not against the page background behind the gradient.
    const worst = Math.min(
      ...surfaces.map((s) => {
        const fg = blend({ ...fgRaw, a: fgRaw.a * opacity }, s)
        return ratio(fg, s)
      }),
    )
    const size = parseFloat(st.fontSize)
    const bold = Number(st.fontWeight) >= 700
    const large = size >= 24 || (size >= 18.66 && bold)
    const disabled =
      el.closest('button, a, input, select, textarea')?.disabled === true
    texts.push({
      text: raw.replace(/\s+/g, ' ').slice(0, 70),
      fg: st.color,
      bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
      gradient: stops.length > 0,
      opacity,
      disabled,
      size,
      ratio: Math.round(worst * 100) / 100,
      required: large ? 3 : 4.5,
      pass: worst >= (large ? 3 : 4.5),
    })
  }

  // --- nested interactive ------------------------------------------------
  const nested = document.querySelectorAll(
    'button button, button a, a button, a a',
  ).length

  // --- label in name (WCAG 2.5.3) ---------------------------------------
  // A control whose visible text is not part of its accessible name breaks
  // voice control: saying what is on screen does not activate the control.
  //
  // A composite card (an airport card showing a code, a name, a severity and
  // a wait time) never has its whole visible string inside the name, because
  // the name reorders and abbreviates it. The requirement is that the visible
  // label is contained in the name, so this compares word by word: every
  // visible word has to appear in the accessible name. A card that shows
  // "BOS" but names itself "Logan International" still fails, because "bos"
  // is not in the name - and that is the real defect.
  const labelInName = []
  const words = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1)
  for (const el of Array.from(
    document.querySelectorAll('button, a[href], input, select, textarea'),
  )) {
    if (!isVisible(el)) continue
    const visibleText = (el.innerText || '').replace(/\s+/g, ' ').trim()
    if (!visibleText) continue
    const name = (
      el.getAttribute('aria-label') ||
      el.textContent ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
    if (!name) continue
    const haystack = name.toLowerCase()
    const missing = words(visibleText).filter((w) => !haystack.includes(w))
    if (missing.length) {
      labelInName.push({ visibleText, name, missing })
    }
  }

  return {
    interactive,
    texts,
    nested,
    labelInName,
    bodyText: document.body.innerText,
  }
}

export const PAGE_TABBABLES = () => {
  // Every control gets a unique marker: two controls can share an accessible
  // name (the picker's x button and its bottom Skip button both say "Skip
  // airport selection"), so names cannot identify a tab stop.
  let n = 0
  return Array.from(
    document.querySelectorAll(
      'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  )
    .filter((el) => {
      const r = el.getBoundingClientRect()
      const st = getComputedStyle(el)
      return (
        r.width > 0 &&
        r.height > 0 &&
        st.visibility !== 'hidden' &&
        st.display !== 'none' &&
        el.tabIndex >= 0 &&
        el.disabled !== true
      )
    })
    .map((el) => {
      const id = `sweep-${n}`
      n += 1
      el.setAttribute('data-sweep-id', id)
      return {
        id,
        label:
          (el.getAttribute('aria-label') || el.textContent || el.tagName)
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60),
        tag: el.tagName.toLowerCase(),
      }
    })
}

export const measureFocus = async (page, expectedStops = 0) => {
  const stops = []
  const seen = new Set()

  const collect = async () => {
    const stop = await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return {
        id: el.getAttribute('data-sweep-id') || '',
        tag: el.tagName.toLowerCase(),
        label:
          (el.getAttribute('aria-label') || el.textContent || el.tagName)
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60),
        outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        outlineVisible:
          s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0,
        boxShadow: s.boxShadow,
        shadowVisible: s.boxShadow !== 'none',
        borderColor: s.borderColor,
        visible: r.width > 0 && r.height > 0,
      }
    })
    if (!stop) return 'leave'
    const key = stop.id || `${stop.tag}|${stop.label}`
    if (seen.has(key)) return 'repeat'
    seen.add(key)
    stops.push(stop)
    return 'new'
  }

  // Forward pass: Tab from wherever the last interaction left the focus.
  //
  // The pass has to be long enough to walk every control on the page. A
  // dashboard lists ~50 airports and every one of them is a tab stop, so a
  // short cap would report the tail of the list as "unreachable" when it is
  // only unreachable by the measurement. The cap scales with the number of
  // tab stops the page actually has.
  const maxStops = Math.max(120, expectedStops * 3 + 20)
  for (let i = 0; i < maxStops; i += 1) {
    await page.keyboard.press('Tab')
    const state = await collect()
    if (state !== 'new') break
  }

  // Backward pass: Chromium leaves the document at the end of the forward
  // pass, so Shift+Tab walks back in from the last control and covers
  // everything the forward pass started past. A repeat is not the end here -
  // only leaving the document is.
  for (let i = 0; i < maxStops; i += 1) {
    await page.keyboard.press('Shift+Tab')
    const state = await collect()
    if (state === 'leave') break
  }

  return stops
}
