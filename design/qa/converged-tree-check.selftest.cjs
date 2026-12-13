/* eslint-disable */
/**
 * Self-test for converged-tree-check.cjs (TIR-1693 / TIR-1432 D2 / TIR-1757).
 *
 * The checks are static text analysis, so they can regress in two directions
 * at once: they can miss a real defect, or they can flag a correct
 * implementation and block the cutover gate on a false positive. Both failure
 * modes are silent. This self-test pins the behaviour on fixtures:
 *
 *   a_static.tsx          static className with a brand fill + /40 ring  -> FLAG C2
 *   b_same_branch.tsx     ternary, fill and ring in the SAME branch       -> FLAG C2
 *   c_cross_branch_ok.tsx ternary, fill and ring in DIFFERENT branches    -> PASS C2
 *   d_faint_only.tsx      /40 ring on a light surface (C1, not C2)        -> FLAG C1
 *   e_option_nested.tsx   <button> inside role="option"                  -> FLAG C9
 *   f_option_clean.tsx    role="option" with only spans                   -> PASS C9
 *   g_combobox.tsx        combobox input without aria-activedescendant    -> FLAG C10
 *   h_option_id.tsx       role="option" carrying an id                    -> PASS C10 (option part)
 *   i_tint_text.tsx       text-slate-500 inside a bg-brand-50 row         -> FLAG C6b
 *   j_close_tags.tsx      slate-500 text AFTER a tinted row (sibling)     -> PASS C6b (close tags pop)
 *   k_ts_generics.tsx     TS generics near the element tree               -> PASS C6b (generics are not tags)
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
  'e_option_nested.tsx': `export const E = () => (
  <ul role="listbox">
    <li role="option" aria-selected="true">
      <button type="button" onClick={() => {}}>SEA Seattle</button>
    </li>
  </ul>
)
`,
  'f_option_clean.tsx': `export const F = () => (
  <ul role="listbox">
    <li role="option" aria-selected="false">
      <span>SEA</span> <span>Seattle</span>
    </li>
  </ul>
)
`,
  'g_combobox.tsx': `export const G = () => (
  <input type="text" aria-autocomplete="list" aria-controls="r" aria-expanded="true" />
)
`,
  'h_option_id.tsx': `export const H = () => (
  <div>
    <input type="text" role="combobox" aria-activedescendant="airport-option-0" />
    <ul role="listbox">
      <li id="airport-option-0" role="option" aria-selected="false">
        <span>SEA</span>
      </li>
    </ul>
  </div>
)
`,
  'i_tint_text.tsx': `export const I = () => (
  <ul role="listbox">
    <li role="option" className="bg-brand-50">
      <span className="text-slate-700">SEA</span>
      <span className="text-xs text-slate-500">Seattle-Tacoma International</span>
    </li>
  </ul>
)
`,
  'j_close_tags.tsx': `export const J = () => (
  <div>
    <ul role="listbox">
      <li role="option" className="bg-brand-50">
        <span>SEA</span>
      </li>
    </ul>
    <button type="button" className="text-sm text-slate-500">Skip</button>
  </div>
)
`,
  'k_ts_generics.tsx': `export const K = () => {
  const [q, setQ] = useState<string | null>(null)
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => setQ(e.target.value)
  return (
    <div>
      <input type="text" onChange={onChange} value={q || ""} aria-label="Search airports" />
      <p className="text-sm text-slate-500">No airports found.</p>
    </div>
  )
}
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
const find = (c, file) => report.findings.some((f) => f.c === c && f.file === file)
const c2 = report.findings.filter((f) => f.c === 'C2').map((f) => f.file)
const c1 = report.findings.filter((f) => f.c === 'C1').map((f) => f.file)

const expect = [
  ['C2 flags the static 1:1 pairing', c2.includes('a_static.tsx')],
  ['C2 flags the same-branch 1:1 pairing', c2.includes('b_same_branch.tsx')],
  ['C2 does NOT flag the correct cross-branch control', !c2.includes('c_cross_branch_ok.tsx')],
  ['C1 flags the faint /40 ring', c1.includes('a_static.tsx') && c1.includes('d_faint_only.tsx')],
  ['C2 flags exactly 2 sites (no phantom duplicates)', c2.length === 2],
  ['C9 flags a nested interactive inside role="option"', find('C9', 'e_option_nested.tsx')],
  ['C9 does NOT flag an option whose children are plain text', !find('C9', 'f_option_clean.tsx')],
  ['C10 flags a combobox without aria-activedescendant', find('C10', 'g_combobox.tsx')],
  ['C10 does NOT flag a combobox that owns aria-activedescendant', !find('C10', 'h_option_id.tsx')],
  ['C6b flags text below 4.5:1 on a tinted fill', find('C6b', 'i_tint_text.tsx')],
  ['C6b does NOT flag text sitting after a closed tinted row (close tags pop)', !find('C6b', 'j_close_tags.tsx')],
  ['C6b does NOT treat TypeScript generics as JSX tags', !find('C6b', 'k_ts_generics.tsx')],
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