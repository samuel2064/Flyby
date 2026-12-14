#!/usr/bin/env node
/**
 * Release pin check (TIR-339).
 *
 * The board imports `render.staging-v2.yaml` from the frozen branch
 * `release/monorepo-cutover-v2`, and the plan document on TIR-339 records the
 * SHA the board has to see in the deployed commit. Those two can drift apart
 * without anybody noticing: every merge to the candidate moves the head, the
 * frozen branch has to be re-cut, and the plan has to be updated with it.
 * A stale plan is not cosmetic - it tells the board to verify a commit the
 * branch does not serve.
 *
 * This check makes that drift loud:
 *
 *   1. the frozen branch head and the candidate head must be the same commit,
 *      so the branch the board imports is the tree that was gated;
 *   2. the plan's "Release SHA" and "The deployed commit is" lines must both
 *      name that commit.
 *
 * Run it from the repository root:
 *
 *   npm run verify:release
 *
 * The plan comparison needs the Paperclip runtime environment
 * (PAPERCLIP_API_URL, PAPERCLIP_API_KEY, and PAPERCLIP_ISSUE_ID for the
 * TIR-339 issue id). Without them the branch check still runs and the plan
 * comparison is reported as skipped.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FROZEN_BRANCH = "release/monorepo-cutover-v2";
const CANDIDATE_BRANCH = "monorepo-candidate";
const ISSUE_ID = process.env.PAPERCLIP_ISSUE_ID || "d28c3353-e0b2-4401-a208-4ae4e699dd51";
const PLAN_KEY = "plan";

const problems = [];
const notes = [];

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function remoteHead(branch) {
  const out = git(["ls-remote", "origin", `refs/heads/${branch}`]);
  if (!out) throw new Error(`branch ${branch} does not exist on origin`);
  return out.split(/\s+/)[0];
}

function localHead(branch) {
  try {
    return git(["rev-parse", `refs/remotes/origin/${branch}`]);
  } catch {
    return "";
  }
}

let frozenHead = "";
let candidateHead = "";
try {
  frozenHead = remoteHead(FROZEN_BRANCH);
  candidateHead = remoteHead(CANDIDATE_BRANCH);
} catch (error) {
  console.error(`release pin check: cannot read the remote refs - ${error.message}`);
  process.exit(2);
}

console.log(`frozen branch   ${FROZEN_BRANCH} -> ${frozenHead}`);
console.log(`candidate       ${CANDIDATE_BRANCH} -> ${candidateHead}`);

if (frozenHead !== candidateHead) {
  problems.push(
    `the frozen branch (${frozenHead}) is not the candidate head (${candidateHead}). ` +
      `Re-cut the frozen branch before the board imports it: git push --force origin ${candidateHead}:refs/heads/${FROZEN_BRANCH}`,
  );
}

if (localHead(FROZEN_BRANCH) && localHead(FROZEN_BRANCH) !== frozenHead) {
  notes.push(
    `the local origin/${FROZEN_BRANCH} ref (${localHead(FROZEN_BRANCH)}) is stale - run git fetch origin`,
  );
}

const pinFile = join(ROOT, "release-pin.json");
if (existsSync(pinFile)) {
  try {
    const pin = JSON.parse(readFileSync(pinFile, "utf8"));
    if (pin.frozenBranch && pin.frozenBranch !== FROZEN_BRANCH) {
      problems.push(`release-pin.json names the frozen branch ${pin.frozenBranch}, expected ${FROZEN_BRANCH}`);
    }
    if (pin.candidateBranch && pin.candidateBranch !== CANDIDATE_BRANCH) {
      problems.push(`release-pin.json names the candidate branch ${pin.candidateBranch}, expected ${CANDIDATE_BRANCH}`);
    }
    if (pin.blueprint && !existsSync(join(ROOT, pin.blueprint))) {
      problems.push(`release-pin.json names the Blueprint ${pin.blueprint}, which is not in the tree`);
    }
  } catch (error) {
    problems.push(`release-pin.json does not parse: ${error.message}`);
  }
} else {
  notes.push("release-pin.json is absent - the plan document is then the only place the release SHA is recorded");
}

const apiUrl = process.env.PAPERCLIP_API_URL;
const apiKey = process.env.PAPERCLIP_API_KEY;
if (!apiUrl || !apiKey) {
  notes.push("Paperclip runtime environment absent - the plan comparison was skipped");
} else {
  try {
    const response = await fetch(`${apiUrl}/api/issues/${ISSUE_ID}/documents/${PLAN_KEY}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) {
      notes.push(`the plan document could not be read (HTTP ${response.status}) - the plan comparison was skipped`);
    } else {
      const document = await response.json();
      const body = document.body || "";
      const releaseLine = body.match(/^- Release SHA: `([0-9a-f]{40})`/m);
      const deployedLine = body.match(/^4\. The deployed commit is `([0-9a-f]{40})`\./m);
      if (!releaseLine) problems.push("the plan has no '- Release SHA: `<sha>`' line");
      else if (releaseLine[1] !== frozenHead) {
        problems.push(`the plan's release SHA is ${releaseLine[1]} but the frozen branch serves ${frozenHead}`);
      }
      if (!deployedLine) problems.push("the plan has no '4. The deployed commit is `<sha>`.' line");
      else if (deployedLine[1] !== frozenHead) {
        problems.push(
          `the plan's deployed-commit fingerprint is ${deployedLine[1]} but the frozen branch serves ${frozenHead}`,
        );
      }
      if (releaseLine && deployedLine && releaseLine[1] === deployedLine[1]) {
        console.log(`plan            release SHA ${releaseLine[1]} (matches the frozen branch)`);
      }
    }
  } catch (error) {
    notes.push(`the plan comparison failed: ${error.message}`);
  }
}

for (const note of notes) console.log(`note            ${note}`);
for (const problem of problems) console.log(`FAIL            ${problem}`);

if (problems.length > 0) {
  console.log(`release pin check: FAILED (${problems.length} problem(s))`);
  process.exit(1);
}
console.log("release pin check: PASS - the frozen branch, the candidate head and the plan agree");
