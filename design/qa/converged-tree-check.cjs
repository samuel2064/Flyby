/* eslint-disable */
/**
 * Converged-tree rev-5 conformance check.
 *
 * Static acceptance check for TIR-1693 (cutover gate) and TIR-1432 (D1/D2).
 * It reads the source of a `packages/web/src` tree and reports PASS / FAIL /
 * WARN per criterion, with file:line for every offender.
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
 *  - C2 is TERNARY-BRANCH AWARE: a preset control that flips fill by state is
 *    one element with a conditional className, and the selected branch carries
 *    the brand FILL while the unselected branch carries the brand RING
 *    (`selected ? '... bg-brand-500 ... focus:ring-white' : '... bg-white ...
 *    focus:ring-brand-500'`). Those are two different rendered elements, so a
 *    block-level scan that pairs any fill with any ring flags a CORRECT
 *    implementation. The block is split at the ternary separators and only a
 *    fill and a ring inside the SAME branch count as a 1:1 pairing.
 *  - A ring on a brand fill is 1:1 because `bg-brand` (Tailwind DEFAULT) and
 *    `brand-500` are the same colour (#0b72d9); a 40% alpha ring of the same
 *    colour composited over that fill is the same colour. `bg-brand-600`
 *    (#0a63bd) + `ring-brand-500/40` composites to ~1.03:1 - also invisible.
 *  - C5 counts DISTINCT SITES, not raw token hits: `text-sky-500` contains the
 *    substring `sky-500`, so a raw scan double-counts every site.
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

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(tsx|ts)$/.test(e.name)) out.push(p)
  }
  return out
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
  slate400: 0,
  undefinedToken: 0,
  reportModalImports: 0,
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
      findings.push({
        c: 'C2',
        file: rel,
        line: i + 1,
        text: fill[0] + ' + ' + ring[0] + ' = 1:1 (invisible)' + (retired ? ' [retired modal]' : ''),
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
add('C6', 'no text-slate-500 (4.34:1) / text-slate-400 (2.56:1) on user-visible text', 'WARN', counts.slate500 + counts.slate400 === 0,
  counts.slate500 + ' x slate-500, ' + counts.slate400 + ' x slate-400', [])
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
