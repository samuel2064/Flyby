/* eslint-disable */
/**
 * Self-test for converged-tree-check.cjs (TIR-1693 / TIR-1432 D2).
 *
 * The C2 ring-on-fill check is static text analysis, so it can regress in two
 * directions at once: it can miss a real 1:1 pairing, or it can flag a correct
 * conditional className (a selected branch carrying the brand FILL next to an
 * unselected branch carrying the brand RING) and block the cutover gate on a
 * false positive. Both failure modes are silent. This self-test pins the
 * behaviour on fixtures:
 *
 *   a_static.tsx          static className with a brand fill + /40 ring  -> FLAG
 *   b_same_branch.tsx     ternary, fill and ring in the SAME branch       -> FLAG
 *   c_cross_branch.tsx    ternary, fill and ring in DIFFERENT branches    -> PASS
 *   d_faint_only.tsx      /40 ring on a light surface (C1, not C2)        -> FLAG C1
 *
 * Usage: node design/qa/converged-tree-check.selftest.cjs
 * Exit code 0 = the checker flagged exactly what it must flag.
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const CHECKER = path.resolve(__dirname, 'converged-tree-check.cjs')

const FIXTURES = {
  'a_static.tsx': `export const A = () => (
  <button className="h-12 bg-brand-500 text-white focus:ring-brand-500/40">static 1:1</button>
)
`,
  'b_same_branch.tsx': `export const B = ({ sel }: { sel: boolean }) => (
  <button
    className={\`h-12 \${
      sel ? 'bg-brand-500 text-white focus:ring-brand-500/40' : 'border-slate-300 bg-white text-slate-700 focus:ring-brand-500'
    }\`}
  >
    same-branch 1:1
  </button>
)
`,
  'c_cross_branch_ok.tsx': `export const C = ({ sel }: { sel: boolean }) => (
  <button
    className={\`h-12 \${
      sel ? 'border-brand-500 bg-brand-500 text-white focus:ring-white' : 'border-slate-300 bg-white text-slate-700 focus:ring-brand-500'
    }\`}
  >
    cross-branch ok
  </button>
)
`,
  'd_faint_only.tsx': `export const D = () => (
  <button className="h-12 bg-white text-slate-700 focus:ring-brand-500/40">faint ring, light surface</button>
)
`,
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'converged-check-selftest-'))
for (const [name, body] of Object.entries(FIXTURES)) {
  fs.writeFileSync(path.join(tmp, name), body, 'utf8')
}

let out
try {
  out = execFileSync(process.execPath, [CHECKER, tmp, '--json'], { encoding: 'utf8' })
} catch (e) {
  // the checker exits 1 on FAIL, which is the expected outcome here
  out = e.stdout || ''
}

const report = JSON.parse(out)
const c2 = report.findings.filter((f) => f.c === 'C2').map((f) => f.file)
const c1 = report.findings.filter((f) => f.c === 'C1').map((f) => f.file)

const expect = [
  ['C2 flags the static 1:1 pairing', c2.includes('a_static.tsx')],
  ['C2 flags the same-branch 1:1 pairing', c2.includes('b_same_branch.tsx')],
  ['C2 does NOT flag the correct cross-branch control', !c2.includes('c_cross_branch_ok.tsx')],
  ['C1 flags the faint /40 ring', c1.includes('a_static.tsx') && c1.includes('d_faint_only.tsx')],
  ['C2 flags exactly 2 sites (no phantom duplicates)', c2.length === 2],
]

let failed = 0
for (const [name, ok] of expect) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name)
  if (!ok) failed++
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log('')
console.log(failed ? 'self-test FAILED: ' + failed + ' expectation(s)' : 'self-test passed')
process.exit(failed ? 1 : 0)