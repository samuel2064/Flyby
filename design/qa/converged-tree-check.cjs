/* eslint-disable */
/**
 * Converged-tree rev-5 conformance check.
 *
 * Static acceptance check for TIR-1693 (cutover gate), TIR-1432 (D1/D2) and
 * TIR-1757 (airport search dropdown, design Screen D). It reads the source of
 * a `packages/web/src` tree and reports PASS / FAIL / WARN per criterion, with
 * file:line for every offender.
 *
 * Usage:
 *   node design/qa/converged-tree-check.cjs <path-to-packages/web/src> [--json]
 *
 * Exit code 0 = no FAIL, 1 = at least one FAIL. It is a proxy for the browser
 * sweep (the browser sweep can only run against a served build), so a PASS
 * here means "the shipped class strings can no longer encode the defect",
 * not "the rendered pixels were measured".
 *
 * Detection notes (learned 2026-12-04, do not simplify these):
 *  - C2 works on the ELEMENT class block, not the single line: the selected
 *    state of a preset control is a template literal on the next line
 *    (`? 'border-brand-500 bg-brand-500 text-white'`), so a line-level scan
 *    misses it. The block is located by walking back to the nearest line that
 *    opens a tag and forward to the nearest line that closes it.
 *  - A ring on a brand fill is 1:1 because `bg-brand` (Tailwind DEFAULT) and
 *    `brand-500` are the same colour (#0b72d9); a 40% alpha ring of the same
 *    colour composited over that fill is the same colour. `bg-brand-600`
 *    (#0a63bd) + `ring-brand-500/40` composites to ~1.03:1 - also invisible.
 *  - C5 counts DISTINCT SITES, not raw token hits: `text-sky-500` contains the
 *    substring `sky-500`, so a raw scan double-counts every site.
 *  - C2 is TERNARY-BRANCH AWARE (TIR-1693 follow-up, 45bf5e3): the block is
 *    split at ternary separators and only a fill and a ring inside the SAME
 *    branch count as a 1:1 pairing.
 *  - C9/C10 (TIR-1757) walk a real JSX element tree (scanTags/buildTree):
 *    C9 flags any button/a/input/select/textarea/Link CHILD of a
 *    role="option" element; C10 requires aria-activedescendant on a
 *    combobox-style input and an id on every role="option". The live
 *    dropdown shipped a <button> inside role="option" and neither.
 *  - CONTRAST IS PER-BACKGROUND, NEVER PER-COLOUR (correction, 2026-12-04):
 *    `text-slate-500` (#64748b) is 4.76:1 on white and 4.55:1 on slate-50 -
 *    both PASS AA for normal text. It is 4.39:1 on brand-50 and 4.34:1 on
 *    slate-100 - both FAIL. A blanket "slate-500 = 4.34:1" claim is wrong.
 *    C6 therefore splits: slate-400 is always a FAIL (2.56:1 on white),
 *    slate-500 is a FAIL only on a tinted fill (C6b) and a WARN elsewhere
 *    (C6c). An ancestor-provided tinted fill is NOT visible to a same-block
 *    scan - the browser sweep is the only way to catch that class.
 */
const fs = require('fs')
const path = require('path')

const args = process.argv.slice(2)
const asJson = args.includes('--json')
const rootArg = args.find((a) => !a.startsWith('--'))
if (!rootArg) {
  console.error('usage: node converged-tree-check.cjs <path-to-packages/web/src> [--json]')
  process.exit(2)
}
const ROOT = path.resolve(rootArg)

const LEGACY_WAIT_HELPERS = ['getWaitColor', 'getWaitBg', 'getCrowdingLevel']
const UNDEFINED_TOKENS = ['brand-200', 'brand-300', 'brand-400', 'brand-800', 'brand-950']
const BRAND_FILL = /bg-brand(?:-500|-600)?(?![0-9/-])/
const BRAND_RING = /focus:ring-brand-500(?![0-9/-])/
const FAINT_RING = /focus:ring-brand-500\/40/g
const FAINT_RING_ONE = /focus:ring-brand-500\/40/
const SKY_VIOLATION = /#0ea5e9|(?:text|bg|ring|border)-sky-500/
const SKY_CHIP = /(?:text|bg)-sky-(?:100|900)/

// --- palette (from packages/web/tailwind.config.cjs + Tailwind defaults) ---
const PALETTE = {
  white: '#ffffff',
  slate50: '#f8fafc',
  slate100: '#f1f5f9',
  slate500: '#64748b',
  slate600: '#475569',
  slate400: '#94a3b8',
  gray500: '#6b7280',
  brand500: '#0b72d9',
  brand50: '#eef7ff',
}

function luminance(hex) {
  const h = hex.replace('#', '')
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  const lin = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)))
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

function contrast(a, b) {
  const l1 = luminance(a)
  const l2 = luminance(b)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

// Text colours that appear on user-visible surfaces.
// TIR-1757 design review 2026-12-04: the brand ramp was missing here, so a
// brand-coloured label sitting on a brand-tinted fill was never collected and
// C6b could not see it (`text-brand` on `bg-brand/10` = 4.15:1, FAIL).
const TEXT_HEX = {
  'text-slate-900': '#0f172a',
  'text-slate-700': '#334155',
  'text-slate-600': '#475569',
  'text-slate-500': '#64748b',
  'text-slate-400': '#94a3b8',
  'text-gray-900': '#111827',
  'text-gray-700': '#374151',
  'text-gray-600': '#4b5563',
  'text-gray-500': '#6b7280',
  'text-gray-400': '#9ca3af',
  // Brand ramp of record (packages/web/tailwind.config.cjs). TIR-1757 design
  // review 2026-12-04: the brand shades were missing from this table, so a
  // brand-coloured label on a brand-tinted fill was never measured and C6b
  // reported PASS on it. `text-brand` (DEFAULT = brand-500 = #0b72d9) on
  // `bg-brand/10` (#e7f1fb) is 4.15:1 - below the 4.5:1 floor for normal text.
  'text-brand': '#0b72d9',
  'text-brand-500': '#0b72d9',
  'text-brand-600': '#0a63bd',
  'text-brand-700': '#0d539c',
  'text-brand-900': '#0f3a66',
}

// Fills that are NOT plain white/slate-50 and therefore change the ratio.
// `bg-brand/10` is alpha - it is resolved against white.
const TINTED_FILLS = [
  { token: 'bg-slate-100', hex: '#f1f5f9' },
  { token: 'bg-slate-200', hex: '#e2e8f0' },
  { token: 'bg-brand-50', hex: '#eef7ff' },
  { token: 'bg-brand-100', hex: '#d9edff' },
  { token: 'bg-brand/10', hex: '#e7f1fb' },
  { token: 'bg-gray-100', hex: '#f3f4f6' },
  { token: 'bg-gray-200', hex: '#e5e7eb' },
]

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(tsx|ts)$/.test(e.name)) out.push(p)
  }
  return out
}

// JSX-aware helpers for the ARIA criteria (C9/C10) and for the background
// resolution used by C6b.
// A global "mask the braces" pass is NOT safe: one unbalanced brace in a
// string literal desynchronises the depth counter and swallows the rest of
// the file. Instead tags are scanned with a small state machine that tracks
// quoted strings and brace depth while looking for the closing `>`.
// Two false-positive traps (fixed 2026-12-04, TIR-1757):
//  - CLOSE TAGS: `</div>` starts with `<` followed by `/`, so a scanner that
//    only accepts `[A-Za-z]` after `<` never sees a close tag and never pops
//    its stack - every later element inherits every earlier one as an
//    ancestor, and a tinted row fills the background of controls that sit
//    far away from it. Close tags are scanned and popped.
//  - TYPESCRIPT GENERICS: `React.ChangeEvent<HTMLInputElement>` and
//    `useState<string | null>(...)` are not JSX. A `<Name>` is only treated
//    as an element when it is self-closing, a void tag, or has a matching
//    `</Name>` later in the file.
const VOID_TAGS = ['input', 'img', 'br', 'hr', 'meta', 'link', 'source', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'area', 'col', 'embed', 'track', 'wbr']

function scanTags(src) {
  const tags = []
  const closeAt = new Map()
  const closeRe = /<\/([A-Za-z][\w.]*)\s*>/g
  let cm
  while ((cm = closeRe.exec(src)) !== null) {
    if (!closeAt.has(cm[1])) closeAt.set(cm[1], [])
    closeAt.get(cm[1]).push(cm.index)
  }
  const hasCloseAfter = (name, i) => {
    const arr = closeAt.get(name)
    if (!arr) return false
    for (const p of arr) if (p > i) return true
    return false
  }
  let i = 0
  while (i < src.length) {
    if (src[i] !== '<') {
      i++
      continue
    }
    const isClose = src[i + 1] === '/'
    const nameStart = isClose ? i + 2 : i + 1
    if (!/[A-Za-z]/.test(src[nameStart] || '')) {
      i++
      continue
    }
    const start = i
    let j = nameStart
    while (j < src.length && /[\w.]/.test(src[j])) j++
    const name = src.slice(nameStart, j)
    let depth = 0
    let quote = null
    while (j < src.length) {
      const c = src[j]
      if (quote) {
        if (c === quote) quote = null
      } else if (c === '"' || c === "'" || c === '`') {
        quote = c
      } else if (c === '{') {
        depth++
      } else if (c === '}') {
        depth--
      } else if (c === '>' && depth === 0) {
        break
      }
      j++
    }
    // The attribute span sits between the name and the closing '>' of the
    // tag (or the end of the source when the '>' was never found).
    const attrEnd = j < src.length && src[j] === '>' ? j : src.length
    const attrsSpan = src.slice(nameStart + name.length, attrEnd)
    const selfClosing = /\/\s*$/.test(attrsSpan) || VOID_TAGS.includes(name)
    i = Math.min(j + 1, src.length)
    if (isClose) {
      tags.push({ name, attrs: '', isClose: true, selfClosing: false, start, end: i, line: src.slice(0, start).split('\n').length })
      continue
    }
    if (selfClosing || hasCloseAfter(name, start)) {
      tags.push({ name, attrs: attrsSpan, isClose: false, selfClosing, start, end: i, line: src.slice(0, start).split('\n').length })
    }
  }
  return tags
}

// Builds an element tree with parent pointers so an ancestor fill can be
// resolved. `children` holds nested element indices.
function buildTree(tags) {
  const stack = []
  tags.forEach((t, i) => {
    t.index = i
    t.children = []
    t.parent = -1
    if (t.isClose) {
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].name === t.name) {
          stack.length = s
          break
        }
      }
      return
    }
    if (stack.length) {
      t.parent = stack[stack.length - 1].index
      tags[t.parent].children.push(i)
    }
    if (!t.selfClosing) stack.push(t)
  })
  return tags
}

const INTERACTIVE_TAGS = ['button', 'a', 'input', 'select', 'textarea', 'Link']

// Extracts the fill classes of an element, ignoring variant-prefixed
// utilities (hover:, focus:, dark:, breakpoints) - those are states, not the
// resting background.
const FILL_RE = /(?:^|[\s'"`])(bg-[a-z]+(?:-\d+)?(?:\/\d+)?)(?=[\s'"`]|$)/g
const TEXT_RE = /(?:^|[\s'"`])(text-(?:(?:slate|gray)-\d{3}|brand(?:-\d{3})?))(?=[\s'"`]|$)/g

function classesOf(attrs) {
  const m = attrs.match(/className\s*=\s*/)
  if (!m) return []
  const from = attrs.indexOf(m[0]) + m[0].length
  let body = attrs.slice(from)
  if (body[0] === '{') {
    let depth = 0
    let end = 0
    for (let k = 0; k < body.length; k++) {
      if (body[k] === '{') depth++
      else if (body[k] === '}') {
        depth--
        if (depth === 0) {
          end = k
          break
        }
      }
    }
    body = body.slice(1, end)
  } else {
    const q = body[0]
    const close = body.indexOf(q, 1)
    body = body.slice(1, close === -1 ? body.length : close)
  }
  return body
}

function fillsOf(attrs) {
  const body = classesOf(attrs)
  const out = []
  let m
  FILL_RE.lastIndex = 0
  while ((m = FILL_RE.exec(body)) !== null) out.push(m[1])
  return out.filter((c) => !/^(?:hover|focus|active|visited|group-hover|peer-focus|dark|sm|md|lg|xl|2xl):/.test(c))
}

function textColorsOf(attrs) {
  const body = classesOf(attrs)
  const out = []
  let m
  TEXT_RE.lastIndex = 0
  while ((m = TEXT_RE.exec(body)) !== null) out.push(m[1])
  return out.filter((c) => !/^(?:hover|focus|active|dark|sm|md|lg|xl|2xl):/.test(c))
}

const files = walk(ROOT, [])
const results = []
const findings = []

function add(id, criterion, severity, ok, detail, offenders) {
  results.push({ id, criterion, severity, status: ok ? 'PASS' : severity, detail, offenders: offenders || [] })
}

const counts = {
  files: files.length,
  ring40: 0,
  ringSolid: 0,
  ringOnFill: 0,
  ringOnFillInRetiredModal: 0,
  legacyWait: 0,
  skySites: 0,
  skyChipSites: 0,
  slate500: 0,
  slate400Text: 0,
  slate400: 0,
  undefinedToken: 0,
  reportModalImports: 0,
  textOnTintFail: 0,
  nestedInteractive: 0,
  comboboxActiveDescendant: 0,
  comboboxMissingActiveDescendant: 0,
  optionWithId: 0,
  optionMissingId: 0,
}

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8')
  const rel = path.relative(ROOT, file).split(path.sep).join('/')
  const lines = src.split(/\r?\n/)
  const retired = /ReportModal\.tsx$/.test(rel)

  lines.forEach((line, i) => {
    const n = (line.match(FAINT_RING) || []).length
    if (n) {
      counts.ring40 += n
      findings.push({ c: 'C1', file: rel, line: i + 1, text: line.trim().slice(0, 120) })
    }
  })

  counts.ringSolid += (src.match(/focus:ring-(?:brand-500|white)(?![0-9/-])/g) || []).length

  // Split a class block into conditional branches: text is cut at every '?'
  // or ':' that sits in CODE context, so the selected and unselected branches
  // of a conditional className become separate segments. Two traps:
  //  - the token 'focus:ring-brand-500' contains a colon, so cutting at every
  //    ':' splits the ring token in half and C2 can never match again (a gate
  //    that cannot fail);
  //  - the ternary usually lives inside a template-literal interpolation
  //    (`className={`h-12 ${sel ? 'A' : 'B'}`}`), so the separators sit
  //    between backticks but NOT inside the backtick string: '${' switches to
  //    code context and its matching '}' switches back.
  // A static class string has no code-context separators, so it stays one
  // segment, exactly as before.
  function branchSegments(block) {
    const segs = []
    let segStart = 0
    const cut = (i) => {
      segs.push(block.slice(segStart, i))
      segStart = i + 1
    }
    const stack = [] // 'brace' | 'bt' (bt = code context opened by ${ )
    let mode = 'code' // code | sq | dq | bt
    for (let i = 0; i < block.length; i++) {
      const ch = block[i]
      const nx = block[i + 1]
      if (mode === 'sq' || mode === 'dq') {
        if (ch === '\\') {
          i++
          continue
        }
        if ((mode === 'sq' && ch === "'") || (mode === 'dq' && ch === '"')) mode = 'code'
        continue
      }
      if (mode === 'bt') {
        if (ch === '\\') {
          i++
          continue
        }
        if (ch === '`') mode = 'code'
        else if (ch === '$' && nx === '{') {
          stack.push('bt')
          mode = 'code'
          i++
        }
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        mode = ch === "'" ? 'sq' : ch === '"' ? 'dq' : 'bt'
        continue
      }
      if (ch === '{') {
        stack.push('brace')
        continue
      }
      if (ch === '}') {
        if (stack.pop() === 'bt') mode = 'bt'
        continue
      }
      if (ch === '?' || ch === ':') cut(i)
    }
    segs.push(block.slice(segStart))
    return segs
  }

  // C2: brand fill + brand ring inside the same element class block, same
  // conditional branch.
  lines.forEach((line, i) => {
    if (!BRAND_RING.test(line) && !FAINT_RING_ONE.test(line)) return
    let start = i
    while (start > 0 && !lines[start].includes('<') && !lines[start].includes('className')) start--
    let end = i
    while (end < lines.length - 1 && !lines[end].includes('>')) end++
    const block = lines.slice(start, end + 1).join('\n')
    for (const seg of branchSegments(block)) {
      const fill = seg.match(BRAND_FILL)
      if (!fill) continue
      const ring = seg.match(FAINT_RING_ONE) || seg.match(BRAND_RING)
      if (!ring) continue
      counts.ringOnFill += 1
      if (retired) counts.ringOnFillInRetiredModal += 1
      const solid = /focus:ring-brand-500(?![0-9/-])/.test(ring[0])
      const fillHex = fill[0] === 'bg-brand-600' ? '#0a63bd' : '#0b72d9'
      const ratio = solid ? contrast(PALETTE.brand500, fillHex) : 1.0
      findings.push({
        c: 'C2',
        file: rel,
        line: i + 1,
        text:
          fill[0] +
          ' + ' +
          ring[0] +
          ' = ' +
          ratio.toFixed(2) +
          ':1 (ring invisible; SC 1.4.11 needs >= 3:1)' +
          (retired ? ' [retired modal]' : ''),
      })
      break
    }
  })

  LEGACY_WAIT_HELPERS.forEach((h) => {
    let idx = src.indexOf(h)
    while (idx !== -1) {
      counts.legacyWait += 1
      findings.push({ c: 'C3', file: rel, line: src.slice(0, idx).split('\n').length, text: h })
      idx = src.indexOf(h, idx + h.length)
    }
  })

  // C5: distinct sky sites (violation vs cosmetic chip)
  lines.forEach((line, i) => {
    if (SKY_VIOLATION.test(line)) {
      counts.skySites += 1
      const toks = line.match(/#0ea5e9|(?:text|bg|ring|border)-sky-500/g) || []
      findings.push({ c: 'C5', file: rel, line: i + 1, text: [...new Set(toks)].join(', ') })
    } else if (SKY_CHIP.test(line)) {
      counts.skyChipSites += 1
      findings.push({ c: 'C5i', file: rel, line: i + 1, text: 'cosmetic sky chip (contrast ok): ' + line.trim().slice(0, 80) })
    }
  })

  UNDEFINED_TOKENS.forEach((t) => {
    let idx = src.indexOf(t)
    while (idx !== -1) {
      counts.undefinedToken += 1
      findings.push({ c: 'C8', file: rel, line: src.slice(0, idx).split('\n').length, text: t })
      idx = src.indexOf(t, idx + t.length)
    }
  })

  if (path.basename(file) === 'ReportModal.tsx') {
    findings.push({ c: 'C7', file: rel, line: 1, text: 'retired ReportModal still present in the tree' })
  }
  if (!retired) {
    const m = src.match(/from\s+['"][^'"]*ReportModal['"]/)
    if (m) {
      counts.reportModalImports += 1
      findings.push({ c: 'C7', file: rel, line: src.slice(0, m.index).split('\n').length, text: 'imports the retired ReportModal' })
    }
  }

  counts.slate500 += (src.match(/text-slate-500/g) || []).length
  counts.slate400 += (src.match(/text-slate-400/g) || []).length

  // C6: light-mode text in slate-400 (2.56:1 on white) is always a FAIL.
  // Decorative icons (svg / aria-hidden) and dark-mode-only variants are
  // excluded - they are not text and are not rendered in light mode.
  const tags = buildTree(scanTags(src))
  tags.forEach((t) => {
    if (t.isClose) return
    const body = classesOf(t.attrs)
    if (!/(?:^|[\s'"`])text-slate-400(?=[\s'"`]|$)/.test(body)) return
    if (/dark:text-slate-400/.test(body) && !/(?:^|[\s'"`])text-slate-400(?=[\s'"`]|$)/.test(body.replace(/dark:text-slate-400/g, ''))) return
    if (t.name === 'svg' || t.name === 'path' || t.name === 'circle' || /aria-hidden/.test(t.attrs)) return
    counts.slate400Text += 1
    findings.push({
      c: 'C6',
      file: rel,
      line: t.line,
      text: 'text-slate-400 on <' + t.name + '> = 2.56:1 on white (FAIL, needs >= 4.5:1)',
    })
  })

  // C6b: a text label sitting on a tinted fill (< 4.5:1).
  // The label's background is the nearest ANCESTOR fill (or its own fill),
  // resolved through the element tree - not a descendant's fill.
  tags.forEach((t) => {
    if (t.isClose) return
    const textColors = textColorsOf(t.attrs)
    if (!textColors.length) return
    let bg = null
    let cur = t
    while (cur) {
      const fills = fillsOf(cur.attrs)
      if (fills.length) {
        bg = fills[0]
        break
      }
      cur = cur.parent >= 0 ? tags[cur.parent] : null
    }
    if (!bg) return
    const tinted = TINTED_FILLS.find((f) => f.token === bg)
    if (!tinted) return
    const hex = TEXT_HEX[textColors[0]]
    if (!hex) return
    const ratio = contrast(hex, tinted.hex)
    if (ratio >= 4.5) return
    counts.textOnTintFail += 1
    findings.push({
      c: 'C6b',
      file: rel,
      line: t.line,
      text:
        textColors[0] +
        ' on ' +
        bg +
        ' = ' +
        ratio.toFixed(2) +
        ':1 (FAIL, needs >= 4.5:1)',
    })
  })

  // C9: no interactive element inside role="option" (nested interactive).
  tags.forEach((t) => {
    if (t.isClose || t.selfClosing) return
    if (!/role=["']option["']/.test(t.attrs)) return
    const bad = t.children
      .map((ci) => tags[ci])
      .find((x) => INTERACTIVE_TAGS.includes(x.name) || /role=["'](button|link|checkbox|tab)["']/.test(x.attrs))
    if (bad) {
      counts.nestedInteractive += 1
      findings.push({
        c: 'C9',
        file: rel,
        line: t.line,
        text: 'role="option" contains <' + bad.name + '> (nested interactive; SR/AT cannot expose the option)',
      })
    }
  })

  // C10: a combobox-style input must own aria-activedescendant and the
  // options it points at must have ids.
  const comboboxTags = tags.filter((t) => !t.isClose && t.name === 'input' && (/aria-autocomplete/.test(t.attrs) || /role=["']combobox["']/.test(t.attrs)))
  comboboxTags.forEach((t) => {
    if (/aria-activedescendant/.test(t.attrs)) {
      counts.comboboxActiveDescendant += 1
    } else {
      counts.comboboxMissingActiveDescendant += 1
      findings.push({
        c: 'C10',
        file: rel,
        line: t.line,
        text: 'combobox input has no aria-activedescendant (keyboard highlight is not announced)',
      })
    }
  })
  tags.forEach((t) => {
    if (!/role=["']option["']/.test(t.attrs)) return
    if (/\bid=["'{]/.test(t.attrs)) {
      counts.optionWithId += 1
    } else {
      counts.optionMissingId += 1
      findings.push({
        c: 'C10',
        file: rel,
        line: t.line,
        text: 'role="option" has no id (cannot be referenced by aria-activedescendant)',
      })
    }
  })
}

const by = (c) => findings.filter((f) => f.c === c)

add('C1', 'no faint focus ring (focus:ring-brand-500/40 = 1.77:1)', 'FAIL', counts.ring40 === 0, counts.ring40 + ' occurrence(s)', by('C1'))
add('C2', 'no focus ring whose colour equals the control own fill (1:1)', 'FAIL', counts.ringOnFill === 0,
  counts.ringOnFill + ' site(s), of which ' + counts.ringOnFillInRetiredModal + ' in the retired ReportModal', by('C2'))
add('C3', 'legacy wait helpers removed (getWaitColor / getWaitBg / getCrowdingLevel)', 'FAIL', counts.legacyWait === 0, counts.legacyWait + ' reference(s)', by('C3'))
add('C4', 'every wait surface uses severityFor + SEVERITY_SPECS', 'FAIL', counts.legacyWait === 0, 'implied by C3: ' + counts.legacyWait + ' legacy reference(s)', by('C3'))
add('C5', 'no legacy sky (#0ea5e9 / sky-500)', 'FAIL', counts.skySites === 0, counts.skySites + ' distinct site(s)', by('C5'))
add('C7', 'retired ReportModal removed and not imported', 'FAIL', by('C7').length === 0, by('C7').length + ' problem(s)', by('C7'))
add('C8', 'no undefined brand tokens (brand-200/300/400/800/950)', 'FAIL', counts.undefinedToken === 0, counts.undefinedToken + ' occurrence(s)', by('C8'))
add('C6', 'no light-mode text in slate-400 (2.56:1 on white)', 'FAIL', counts.slate400Text === 0,
  counts.slate400Text + ' light-mode text site(s) (of ' + counts.slate400 + ' raw tokens; decorative icons and dark-mode-only variants excluded)', by('C6'))
add('C6b', 'every text colour on a tinted fill is >= 4.5:1', 'FAIL', counts.textOnTintFail === 0,
  counts.textOnTintFail + ' site(s) below 4.5:1 on a tinted fill (slate-500 itself is 4.76:1 on white and 4.55:1 on slate-50 - both PASS)', by('C6b'))
add('C6c', 'text-slate-500 usage reviewed against its actual background', 'WARN', counts.slate500 === 0,
  counts.slate500 + ' x slate-500 (passes on white/slate-50; fails only on tinted fills - see C6b)', [])
add('C9', 'no interactive element nested inside role="option"', 'FAIL', counts.nestedInteractive === 0,
  counts.nestedInteractive + ' nested interactive(s)', by('C9'))
add('C10', 'combobox exposes aria-activedescendant and every option has an id', 'FAIL',
  counts.comboboxMissingActiveDescendant === 0 && counts.optionMissingId === 0,
  counts.comboboxMissingActiveDescendant + ' combobox without aria-activedescendant, ' +
    counts.optionMissingId + ' option(s) without id (' + counts.optionWithId + ' with id)', by('C10'))
add('C5i', 'sky palette used only for the brand ramp (informational)', 'INFO', true, counts.skyChipSites + ' cosmetic chip site(s)', by('C5i'))

const fails = results.filter((r) => r.status === 'FAIL')
const warns = results.filter((r) => r.status === 'WARN')

if (asJson) {
  console.log(JSON.stringify({ root: ROOT, counts, results, findings }, null, 2))
} else {
  console.log('converged-tree rev-5 conformance check')
  console.log('root: ' + ROOT)
  console.log('files scanned: ' + counts.files + ' | solid focus rings: ' + counts.ringSolid)
  console.log('')
  for (const r of results) {
    console.log((r.status === 'PASS' ? 'PASS  ' : r.status + ' ') + r.id + '  ' + r.criterion + '  [' + r.detail + ']')
    for (const o of r.offenders.slice(0, 8)) console.log('        ' + o.file + ':' + o.line + '  ' + o.text)
    if (r.offenders.length > 8) console.log('        ... +' + (r.offenders.length - 8) + ' more')
  }
  console.log('')
  console.log('FAIL: ' + fails.length + ' | WARN: ' + warns.length + ' | solid rings: ' + counts.ringSolid)
}

process.exit(fails.length ? 1 : 0)
