#!/usr/bin/env node
/**
 * Dual-tree cutover rehearsal preparation (TIR-339, M4 Phase 4).
 *
 * The timed rollback rehearsal needs one disposable branch that can serve both
 * Render profiles: the approved candidate tree and the legacy `apps/` profile
 * copied back from `main`. Building that tree by hand at cutover time is
 * where mistakes happen, so this script builds it, proves both profiles are
 * present, and records the evidence.
 *
 *   node scripts/prepare-cutover-tree.mjs --sha <approved-sha> [--base origin/main]
 *        [--branch release/monorepo-cutover-rehearsal] [--worktree <dir>]
 *        [--push] [--allow-unpinned] [--evidence <file>] [--dry-run]
 *
 * The script never touches a deployed service or a database. It writes a
 * branch, one commit and one evidence file, and it refuses to prepare a
 * rehearsal for a SHA that is not the frozen release pin unless
 * `--allow-unpinned` is given.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const DEFAULT_BASE = "origin/main";
export const DEFAULT_BRANCH = "release/monorepo-cutover-rehearsal";
export const FROZEN_BRANCH = "release/monorepo-cutover-v2";
export const CANDIDATE_BRANCH = "monorepo-candidate";
export const DEFAULT_EVIDENCE = "docs/evidence/tir-339/cutover-rehearsal-tree.json";

export const REQUIRED_PATHS = {
  candidate: [
    "packages/api/package.json",
    "packages/web/package.json",
    "packages/api/write-dist-cjs-package.cjs",
    "packages/api/prisma/deploy/schema.postgres.prisma",
    "scripts/verify-deploy-parity.mjs",
  ],
  legacy: ["apps/api/package.json", "apps/web/package.json"],
};

/** Carried forward from the legacy base: the rollback profile and the
 * infrastructure source of truth that the running services are described by. */
export const CARRIED_DIRS = ["apps", "infra", "ci-cd"];

export const PROFILE_SETTINGS = {
  candidate: {
    api: {
      root: "packages/api",
      build: "npm install --include=dev && npx prisma generate --schema prisma/deploy/schema.postgres.prisma && npm run build",
      preDeploy: "npx prisma migrate deploy --schema prisma/deploy/schema.postgres.prisma && npx tsx prisma/seed.ts --catalog-only",
      start: "node dist/server.js",
    },
    web: { root: "packages/web", build: "npm install --include=dev && npm run build", publish: "dist" },
  },
  legacy: {
    api: {
      root: "apps/api",
      build: "npm ci --omit=dev && npx prisma generate",
      preDeploy: "npx prisma migrate deploy",
      start: "npm start",
    },
    web: { root: "apps/web", build: "npm ci && npm run build", publish: "dist" },
  },
};

export function parseArgs(argv) {
  const arg = (flag, dflt) => {
    const i = argv.indexOf(flag);
    if (i < 0) return dflt;
    const next = argv[i + 1];
    return next !== undefined && !next.startsWith("--") ? next : dflt;
  };
  return {
    sha: arg("--sha", ""),
    base: arg("--base", DEFAULT_BASE),
    branch: arg("--branch", DEFAULT_BRANCH),
    worktree: arg("--worktree", ""),
    evidence: arg("--evidence", ""),
    repoRoot: arg("--repo-root", ""),
    message: arg("--message", ""),
    push: argv.includes("--push"),
    allowUnpinned: argv.includes("--allow-unpinned"),
    dryRun: argv.includes("--dry-run"),
    force: argv.includes("--force"),
  };
}

export function validateSha(sha) {
  if (!sha) return "no --sha was given; pass the approved release SHA";
  if (!/^[0-9a-f]{40}$/.test(sha)) return `the SHA must be 40 lowercase hex characters, got "${sha}"`;
  return null;
}

export function missingPaths(existing, required) {
  const have = new Set(existing);
  return required.filter((path) => !have.has(path));
}

export function summarizeVerification(checks) {
  const lines = checks.map((check) => `${check.ok ? "PASS" : "FAIL"}  ${check.name}${check.detail ? ` - ${check.detail}` : ""}`);
  return { ok: checks.every((check) => check.ok), lines };
}

export function profileTables() {
  const rows = [];
  for (const [name, profile] of Object.entries(PROFILE_SETTINGS)) {
    for (const [service, settings] of Object.entries(profile)) {
      rows.push(
        `${name} ${service}: root=${settings.root} | build=${settings.build} | pre-deploy=${settings.preDeploy ?? "n/a"} | start=${settings.start ?? "n/a"} | publish=${settings.publish ?? "n/a"}`,
      );
    }
  }
  return rows.join("\n");
}

export function rehearsalSteps() {
  return [
    "1. board applies the candidate profile to the v2 pair and deploys; verify health, the deployed-build fingerprint, staging verification 10/10 and the candidate manifest contract",
    "2. board applies the legacy profile and deploys; verify health and the legacy API/web contract",
    "3. board applies the candidate profile again and deploys; verify the candidate fingerprint, staging verification 10/10 and the candidate manifest contract",
    "4. record start/end timestamps, Render deploy IDs, observed cold-start time and every failed check",
  ];
}

function runGit(args, cwd, { allowFailure = false } = {}) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    if (allowFailure) return null;
    const detail = String(error.stderr || error.message || error).trim();
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
}

function remoteHead(repoRoot, branch) {
  const out = runGit(["ls-remote", "origin", `refs/heads/${branch}`], repoRoot, { allowFailure: true });
  if (!out) return "";
  return out.split(/\s+/)[0];
}

/** The legacy tree the plan pins for the rollback profile. `main` moves, so the
 * plan is the only record of which commit the rollback was audited against. */
export async function legacyPinFromPlan() {
  const apiUrl = process.env.PAPERCLIP_API_URL;
  const apiKey = process.env.PAPERCLIP_API_KEY;
  const issueId = process.env.PAPERCLIP_ISSUE_ID || "d28c3353-e0b2-4401-a208-4ae4e699dd51";
  if (!apiUrl || !apiKey) return null;
  try {
    const response = await fetch(`${apiUrl}/api/issues/${issueId}/documents/plan`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) return null;
    const document = await response.json();
    const match = (document.body || "").match(/Legacy tree: `main` at `([0-9a-f]{40})`/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function commitIdentity(repoRoot) {
  const email = runGit(["config", "user.email"], repoRoot, { allowFailure: true });
  const name = runGit(["config", "user.name"], repoRoot, { allowFailure: true });
  if (email && name) return { email, name };
  return { email: "cutover@flyby.local", name: "Flyby Cutover" };
}

function listFiles(cwd) {
  const out = runGit(["ls-files"], cwd);
  return out ? out.split("\n") : [];
}

export async function prepareDualTree(options) {
  const repoRoot = options.repoRoot;
  const sha = options.sha;
  const base = options.base;
  const branch = options.branch;
  const worktree = options.worktree;
  const checks = [];
  const notes = [];

  const shaError = validateSha(sha);
  if (shaError) throw new Error(shaError);

  const resolvedSha = runGit(["rev-parse", "--verify", `${sha}^{commit}`], repoRoot);
  const resolvedBase = runGit(["rev-parse", "--verify", `${base}^{commit}`], repoRoot);
  checks.push({ name: "the release SHA resolves to a commit", ok: true, detail: resolvedSha });
  checks.push({ name: "the legacy base resolves to a commit", ok: true, detail: resolvedBase });

  const frozen = remoteHead(repoRoot, FROZEN_BRANCH);
  if (!frozen) {
    notes.push(`no ${FROZEN_BRANCH} branch on origin - the release pin comparison was skipped`);
  } else if (frozen !== resolvedSha) {
    const candidate = remoteHead(repoRoot, CANDIDATE_BRANCH);
    if (!options.allowUnpinned && frozen !== resolvedSha && candidate !== resolvedSha) {
      throw new Error(
        `the SHA ${resolvedSha} is neither the frozen branch head (${frozen}) nor the candidate head (${candidate || "unknown"}); ` +
          "prepare the rehearsal from the approved release SHA or pass --allow-unpinned",
      );
    }
    notes.push(
      `the SHA ${resolvedSha} is not the frozen branch head (${frozen}); the rehearsal would deploy a commit that was not the gated one`,
    );
  }

  const legacyPin = await legacyPinFromPlan();
  if (!legacyPin) {
    notes.push("the plan's legacy pin could not be read - the rollback profile was not compared with the audited legacy tree");
  } else if (legacyPin !== resolvedBase) {
    notes.push(
      `the legacy base ${resolvedBase} is not the plan's pinned legacy tree ${legacyPin}; ` +
        "confirm that production runs the resolved base (board action: the Render deploy list) before the rehearsal",
    );
  }

  const identity = commitIdentity(repoRoot);
  const localBranch = runGit(["rev-parse", "--verify", `refs/heads/${branch}`], repoRoot, { allowFailure: true });
  if (localBranch && !options.force) {
    throw new Error(`the local branch ${branch} already exists at ${localBranch}; pass --force to rebuild it`);
  }

  if (options.dryRun) {
    return {
      dryRun: true,
      resolvedSha,
      resolvedBase,
      branch,
      worktree,
      checks,
      notes,
      commit: "",
      evidencePath: "",
    };
  }

  if (existsSync(worktree)) {
    runGit(["worktree", "remove", "--force", worktree], repoRoot, { allowFailure: true });
  }
  runGit(["worktree", "prune"], repoRoot);
  runGit(["worktree", "add", "--detach", worktree, resolvedBase], repoRoot);
  if (localBranch) runGit(["branch", "-D", branch], repoRoot, { allowFailure: true });
  runGit(["switch", "-c", branch], worktree);

  runGit(["rm", "-rf", "."], worktree);
  runGit(["checkout", resolvedSha, "--", "."], worktree);
  const carried = CARRIED_DIRS.filter((dir) => runGit(["cat-file", "-e", `${resolvedBase}:${dir}`], repoRoot, { allowFailure: true }) !== null);
  for (const dir of carried) runGit(["checkout", resolvedBase, "--", dir], worktree);
  for (const dir of CARRIED_DIRS.filter((dir) => !carried.includes(dir))) {
    notes.push(`the legacy base has no ${dir}/ directory - nothing was carried forward for it`);
  }
  runGit(["add", "-A"], worktree);
  runGit(
    [
      "-c",
      `user.email=${identity.email}`,
      "-c",
      `user.name=${identity.name}`,
      "commit",
      "-m",
      options.message || `Prepare dual-tree cutover rehearsal (${resolvedSha.slice(0, 12)})`,
      "-m",
      `Candidate tree: ${resolvedSha}\nLegacy profile: ${resolvedBase}\n\nCo-Authored-By: Flyby Cutover <cutover@flyby.local>`,
    ],
    worktree,
  );

  const commit = runGit(["rev-parse", "HEAD"], worktree);
  const parent = runGit(["rev-parse", "HEAD^"], worktree);
  const candidateTreeMatches = runGit(
    ["diff", "--quiet", resolvedSha, "--", ".", ...CARRIED_DIRS.map((dir) => `:(exclude)${dir}`)],
    worktree,
    { allowFailure: true },
  );
  const legacyTreeMatches = runGit(["diff", "--quiet", resolvedBase, "--", ...carried], worktree, { allowFailure: true });
  const files = listFiles(worktree);
  const missingCandidate = missingPaths(files, REQUIRED_PATHS.candidate);
  const missingLegacy = missingPaths(files, REQUIRED_PATHS.legacy);

  checks.push({
    name: "the candidate tree is byte-identical to the approved SHA",
    ok: candidateTreeMatches === "",
    detail: candidateTreeMatches === "" ? resolvedSha : "the rehearsal tree differs from the approved SHA outside apps/",
  });
  checks.push({
    name: "the carried legacy directories are byte-identical to the base",
    ok: legacyTreeMatches === "",
    detail: legacyTreeMatches === "" ? `${carried.join(", ")} from ${resolvedBase}` : "the carried directories differ from the legacy base",
  });
  checks.push({
    name: "the candidate profile files are present",
    ok: missingCandidate.length === 0,
    detail: missingCandidate.length === 0 ? `${REQUIRED_PATHS.candidate.length} paths` : `missing ${missingCandidate.join(", ")}`,
  });
  checks.push({
    name: "the legacy profile files are present",
    ok: missingLegacy.length === 0,
    detail: missingLegacy.length === 0 ? `${REQUIRED_PATHS.legacy.length} paths` : `missing ${missingLegacy.join(", ")}`,
  });
  checks.push({
    name: "the rehearsal commit sits on the legacy base",
    ok: parent === resolvedBase,
    detail: parent === resolvedBase ? resolvedBase : `parent is ${parent}`,
  });

  const summary = summarizeVerification(checks);
  if (!summary.ok) {
    runGit(["worktree", "remove", "--force", worktree], repoRoot, { allowFailure: true });
    runGit(["worktree", "prune"], repoRoot);
    throw new Error(`the dual-tree rehearsal did not verify:\n${summary.lines.join("\n")}`);
  }

  if (options.push) {
    runGit(["push", "--force-with-lease", "origin", `${branch}:${branch}`], repoRoot);
  }

  const evidencePath = options.evidence;
  if (evidencePath) {
    mkdirSync(dirname(evidencePath), { recursive: true });
    writeFileSync(
      evidencePath,
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          releaseSha: resolvedSha,
          legacyBase: resolvedBase,
          branch,
          commit,
          parent,
          carriedDirs: carried,
          pushed: Boolean(options.push),
          requiredPaths: REQUIRED_PATHS,
          checks,
          notes,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  }

  runGit(["worktree", "remove", "--force", worktree], repoRoot, { allowFailure: true });
  runGit(["worktree", "prune"], repoRoot);

  return { dryRun: false, resolvedSha, resolvedBase, branch, worktree, commit, checks, notes, evidencePath };
}

function printResult(result, options) {
  console.log(`release SHA    ${result.resolvedSha}`);
  console.log(`legacy base    ${result.resolvedBase}`);
  console.log(`branch         ${result.branch}`);
  if (result.commit) console.log(`commit         ${result.commit}`);
  console.log("");
  for (const line of summarizeVerification(result.checks).lines) console.log(line);
  for (const note of result.notes) console.log(`note           ${note}`);
  console.log("");
  console.log("Render service profiles:");
  console.log(profileTables());
  console.log("");
  console.log("Rehearsal sequence:");
  for (const step of rehearsalSteps()) console.log(step);
  if (options.dryRun) console.log("\ndry run - no branch, commit or evidence file was written");
  if (options.push && result.commit) console.log(`\npushed ${result.branch} to origin`);
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const options = parseArgs(process.argv.slice(2));
  const repoRoot = options.repoRoot ? resolve(options.repoRoot) : SCRIPT_ROOT;
  const worktree = options.worktree
    ? resolve(options.worktree)
    : join(tmpdir(), `flyby-cutover-rehearsal-${options.branch.replace(/[^a-zA-Z0-9]+/g, "-")}`);
  const evidence = options.evidence
    ? resolve(options.evidence)
    : join(repoRoot, DEFAULT_EVIDENCE);
  try {
    const result = await prepareDualTree({ ...options, repoRoot, worktree, evidence });
    printResult(result, options);
  } catch (error) {
    console.error(`prepare-cutover-tree: ${error.message}`);
    process.exit(1);
  }
}
