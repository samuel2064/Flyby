import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BASE,
  DEFAULT_BRANCH,
  REQUIRED_PATHS,
  missingPaths,
  parseArgs,
  profileTables,
  rehearsalSteps,
  summarizeVerification,
  validateSha,
} from "../../scripts/prepare-cutover-tree.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scriptPath = join(repoRoot, "scripts", "prepare-cutover-tree.mjs");

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function writeFile(root: string, path: string, body: string): void {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, body, "utf8");
}

function createFakeRepo(root: string): { base: string; sha: string } {
  writeFile(root, "apps/api/package.json", '{"name":"legacy-api"}\n');
  writeFile(root, "apps/web/package.json", '{"name":"legacy-web"}\n');
  git(root, "init", "-b", "main");
  git(root, "config", "user.email", "test@flyby.local");
  git(root, "config", "user.name", "Flyby Test");
  git(root, "add", "-A");
  git(root, "commit", "-m", "legacy main tree");
  const base = git(root, "rev-parse", "HEAD");

  git(root, "checkout", "-b", "candidate");
  rmSync(join(root, "apps"), { recursive: true, force: true });
  for (const path of REQUIRED_PATHS.candidate) writeFile(root, path, "{}\n");
  git(root, "add", "-A");
  git(root, "commit", "-m", "candidate tree");
  const sha = git(root, "rev-parse", "HEAD");
  return { base, sha };
}

describe("prepare-cutover-tree argument handling", () => {
  it("keeps the documented defaults", () => {
    const options = parseArgs([]);
    expect(options.sha).toBe("");
    expect(options.base).toBe(DEFAULT_BASE);
    expect(options.branch).toBe(DEFAULT_BRANCH);
    expect(options.push).toBe(false);
    expect(options.dryRun).toBe(false);
    expect(options.allowUnpinned).toBe(false);
  });

  it("reads every flag", () => {
    const options = parseArgs([
      "--sha",
      "a".repeat(40),
      "--base",
      "origin/main",
      "--branch",
      "release/other",
      "--worktree",
      "C:/tmp/wt",
      "--evidence",
      "C:/tmp/evidence.json",
      "--push",
      "--allow-unpinned",
      "--dry-run",
      "--force",
    ]);
    expect(options.sha).toBe("a".repeat(40));
    expect(options.branch).toBe("release/other");
    expect(options.worktree).toBe("C:/tmp/wt");
    expect(options.evidence).toBe("C:/tmp/evidence.json");
    expect(options.push).toBe(true);
    expect(options.allowUnpinned).toBe(true);
    expect(options.dryRun).toBe(true);
    expect(options.force).toBe(true);
  });

  it("does not let a flag swallow the next flag", () => {
    const options = parseArgs(["--sha", "--push"]);
    expect(options.sha).toBe("");
    expect(options.push).toBe(true);
  });
});

describe("prepare-cutover-tree release pin rules", () => {
  it("rejects a missing or malformed SHA", () => {
    expect(validateSha("")).toMatch(/no --sha/);
    expect(validateSha("829cd48")).toMatch(/40 lowercase hex/);
    expect(validateSha("Z".repeat(40))).toMatch(/40 lowercase hex/);
    expect(validateSha("a".repeat(40))).toBeNull();
  });

  it("names the paths that are missing", () => {
    expect(missingPaths(["apps/api/package.json"], REQUIRED_PATHS.legacy)).toEqual(["apps/web/package.json"]);
    expect(missingPaths(REQUIRED_PATHS.candidate, REQUIRED_PATHS.candidate)).toEqual([]);
  });

  it("fails the summary when one check failed", () => {
    const summary = summarizeVerification([
      { name: "a", ok: true },
      { name: "b", ok: false, detail: "missing apps/web/package.json" },
    ]);
    expect(summary.ok).toBe(false);
    expect(summary.lines.join("\n")).toContain("FAIL  b - missing apps/web/package.json");
  });
});

describe("prepare-cutover-tree operator output", () => {
  it("prints both Render profiles and the three-step rehearsal", () => {
    const tables = profileTables();
    expect(tables).toContain("candidate api: root=packages/api");
    expect(tables).toContain("legacy api: root=apps/api");
    expect(tables).toContain("candidate web: root=packages/web");
    expect(tables).toContain("legacy web: root=apps/web");
    const steps = rehearsalSteps();
    expect(steps).toHaveLength(4);
    expect(steps[1]).toContain("legacy profile");
    expect(steps[2]).toContain("candidate profile again");
  });
});

describe("prepare-cutover-tree dual-tree build", () => {
  it(
    "builds a rehearsal commit that carries the candidate tree and the legacy profile",
    () => {
      const root = mkdtempSync(join(tmpdir(), "flyby-cutover-test-"));
      const worktree = join(root, "wt");
      const evidence = join(root, "evidence.json");
      try {
        const { base, sha } = createFakeRepo(root);
        const run = spawnSync(
          process.execPath,
          [
            scriptPath,
            "--sha",
            sha,
            "--base",
            base,
            "--branch",
            "release/rehearsal-test",
            "--repo-root",
            root,
            "--worktree",
            worktree,
            "--evidence",
            evidence,
          ],
          { encoding: "utf8" },
        );
        expect(run.status, run.stderr).toBe(0);

        const commit = git(root, "rev-parse", "refs/heads/release/rehearsal-test");
        expect(git(root, "rev-parse", `${commit}^`)).toBe(base);

        const tree = git(root, "ls-tree", "-r", "--name-only", commit).split("\n");
        for (const path of [...REQUIRED_PATHS.candidate, ...REQUIRED_PATHS.legacy]) {
          expect(tree).toContain(path);
        }

        const written = JSON.parse(readFileSync(evidence, "utf8"));
        expect(written.releaseSha).toBe(sha);
        expect(written.legacyBase).toBe(base);
        expect(written.checks.every((check: { ok: boolean }) => check.ok)).toBe(true);
        expect(existsSync(worktree)).toBe(false);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    120000,
  );

  it(
    "refuses an unpinned SHA and writes nothing",
    () => {
      const root = mkdtempSync(join(tmpdir(), "flyby-cutover-test-"));
      try {
        const { base, sha } = createFakeRepo(root);
        const run = spawnSync(
          process.execPath,
          [scriptPath, "--sha", "not-a-sha", "--base", base, "--repo-root", root],
          { encoding: "utf8" },
        );
        expect(run.status).toBe(1);
        expect(run.stderr).toContain("40 lowercase hex");
        expect(
          spawnSync("git", ["branch", "--list", "release/rehearsal-test"], { cwd: root, encoding: "utf8" }).stdout.trim(),
        ).toBe("");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    120000,
  );
});

describe("M4 runbook wiring", () => {
  it("points the operator at the rehearsal script", () => {
    const runbook = readFileSync(join(repoRoot, "docs", "M4-CUTOVER-ROLLBACK.md"), "utf8");
    expect(runbook).toContain("prepare-cutover-tree");
    expect(runbook).toContain("prepare:cutover-rehearsal");
  });
});
