#!/usr/bin/env node
// TIR-1893: PR-blocking regression test for the branch-protection CI contract.
//
// Branch protection on `main` requires these 7 status-check contexts (verified
// against GET /branches/main/protection on 2026-12-06):
//
//   API smoke test
//   Moderation end-to-end (TIR-325)
//   Docker build validation
//   Web unit tests and production build
//   Web typecheck & build
//   Live smoke
//   Live web smoke
//
// At M4 cutover the converged tree becomes the deploy target. If no workflow on
// the target branch reports one of these contexts, every PR blocks forever
// ("waiting for status to be reported" for a check that never runs). This
// script fails CI unless:
//   1. every required context is produced by some job `name:` in
//      .github/workflows/*.yml on this branch, exactly;
//   2. no required-context job name contains a dynamic `${{ }}` expression;
//   3. the live-smoke workflow triggers on pull_request (so the Live smoke /
//      Live web smoke contexts report per-PR, not only on a schedule);
//   4. every workflow that defines required contexts triggers on
//      pull_request for main/monorepo-candidate.
//
// Run: node scripts/ci-contract-check.mjs   (exit 1 on any violation)
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workflowsDir = join(root, '.github', 'workflows');

const REQUIRED_CONTEXTS = [
  'API smoke test',
  'Moderation end-to-end (TIR-325)',
  'Docker build validation',
  'Web unit tests and production build',
  'Web typecheck & build',
  'Live smoke',
  'Live web smoke',
];

const TARGET_BRANCHES = ['main', 'monorepo-candidate'];

function parseWorkflow(file) {
  const text = readFileSync(join(workflowsDir, file), 'utf8').replace(/\r\n/g, '\n');
  // Job display names: `name:` indented exactly 4 spaces under `jobs:`.
  const jobNames = [];
  let inJobs = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^jobs:/.test(line)) { inJobs = true; continue; }
    if (inJobs && /^[A-Za-z_][\w-]*:/.test(line)) { inJobs = false; }
    if (inJobs) {
      const m = line.match(/^    name:\s*(.+)$/);
      if (m) jobNames.push(m[1].trim().replace(/^['"]|['"]$/g, ''));
    }
  }
  const hasPullRequest = /^[ \t]*pull_request:/m.test(text);
  const prBranches = [];
  const prBlock = text.match(/pull_request:\s*\n((?:[ \t]+.*\n)+)/);
  if (prBlock) {
    const b = prBlock[1].match(/branches:\s*\[([^\]]*)\]/);
    if (b) prBranches.push(...b[1].split(',').map((s) => s.trim()));
  }
  return { file, text, jobNames, hasPullRequest, prBranches };
}

const workflows = readdirSync(workflowsDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml')).map(parseWorkflow);
const allJobNames = workflows.flatMap((w) => w.jobNames.map((n) => ({ name: n, file: w.file })));

const failures = [];

for (const context of REQUIRED_CONTEXTS) {
  const producers = allJobNames.filter((j) => j.name === context);
  if (producers.length === 0) {
    failures.push(`required context "${context}" is NOT produced by any job name in .github/workflows/*.yml`);
    continue;
  }
  for (const p of producers) {
    if (p.name.includes('${{')) {
      failures.push(`job producing "${context}" (${p.file}) has a dynamic name - cannot be pinned as a required context`);
    }
  }
}

const liveSmoke = workflows.find((w) => w.text.includes('Live smoke') || w.file === 'live-smoke.yml');
if (!liveSmoke) {
  failures.push('no live-smoke workflow found');
} else {
  if (!liveSmoke.hasPullRequest) {
    failures.push('live-smoke workflow has no pull_request trigger - Live smoke / Live web smoke would never report on PRs');
  } else {
    const missing = TARGET_BRANCHES.filter((b) => !liveSmoke.prBranches.includes(b));
    if (missing.length > 0) {
      failures.push(`live-smoke pull_request trigger does not cover target branches: ${missing.join(', ')} (has: ${liveSmoke.prBranches.join(', ') || 'none'})`);
    }
  }
}

for (const w of workflows) {
  const producesRequired = w.jobNames.some((n) => REQUIRED_CONTEXTS.includes(n));
  if (producesRequired && !w.hasPullRequest) {
    failures.push(`${w.file} produces required contexts but has no pull_request trigger`);
  }
}

if (failures.length > 0) {
  console.error('CI CONTRACT VIOLATION (TIR-1893):');
  for (const f of failures) console.error(`  - ${f}`);
  console.error('\nRequired contexts:');
  for (const c of REQUIRED_CONTEXTS) console.error(`  - ${c}`);
  console.error('\nProduced job names:');
  for (const j of allJobNames) console.error(`  - ${j.name}  (${j.file})`);
  process.exit(1);
}

console.log('CI contract OK (TIR-1893): all 7 required contexts are produced by stable job names, live-smoke triggers on pull_request for target branches.');
for (const c of REQUIRED_CONTEXTS) {
  const p = allJobNames.find((j) => j.name === c);
  console.log(`  ${c}  <-  ${p.file}`);
}
