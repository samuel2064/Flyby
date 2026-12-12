import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// The harness is plain ESM; importing it here exercises the exact functions
// the `node packages/web/scripts/live-web-smoke.mjs` CLI runs. Playwright is
// imported lazily inside the runner, so this test stays hermetic.
import {
  checkConvergedMarkers,
  checkManifestIcons,
  classifyAirportFreshnessBadge,
  classifyDashboardAirportRows,
  classifyDeployedBuild,
  classifyTouchTargets,
  classifyCheckpointSurface,
  classifyHistoryAvailability,
  classifyHistorySurface,
  DASHBOARD_AIRPORT_CARD_SELECTOR,
  DASHBOARD_ROW_SELECTOR,
  DEFAULT_URL,
  EMPTY_STATE_PATTERNS,
  isDeadLinkProbeRequest,
  isIgnorableConsoleError,
  parseArgs,
  REQUIRED_MANIFEST_COLOR,
  REQUIRED_MANIFEST_DESCRIPTION,
  REQUIRED_MANIFEST_ICONS,
  resolveCustomMinutes,
} from "../web/scripts/live-web-smoke.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Live web DOM smoke harness test (converged tree - packages/web).
 *
 * packages/web/scripts/live-web-smoke.mjs is the post-cutover browser smoke that proves the
 * shipped PWA resolves to data, an honest empty state or an honest error
 * state - the rule PR #119 introduced in the deploy tree. These tests lock the
 * decision logic (including the negative control that keeps a silently empty
 * view a FAILURE) without needing a browser.
 */

describe("live-web-smoke surface classifier (PR #119 rule)", () => {
  it("treats rendered rows as resolved", () => {
    const result = classifyCheckpointSurface({ rowCount: 4 });
    expect(result.state).toBe("data");
    expect(result.resolved).toBe(true);
  });

  it("treats an honest empty state as resolved (a data state, not a defect)", () => {
    const result = classifyCheckpointSurface({ rowCount: 0, hasEmptyState: true });
    expect(result.state).toBe("empty");
    expect(result.resolved).toBe(true);
  });

  it("treats an honest error state as resolved", () => {
    const result = classifyCheckpointSurface({ rowCount: 0, hasErrorState: true });
    expect(result.state).toBe("error");
    expect(result.resolved).toBe(true);
  });

  it("FAILS a view with neither rows nor an honest state (negative control)", () => {
    const result = classifyCheckpointSurface({ rowCount: 0 });
    expect(result.state).toBe("blank");
    expect(result.resolved).toBe(false);
    expect(result.detail).toContain("no honest empty/error state");
  });

  it("defaults to the failing state when called with no arguments", () => {
    expect(classifyCheckpointSurface().resolved).toBe(false);
  });
});

describe("live-web-smoke airport freshness badge contract (TIR-2123)", () => {
  it("fails when the badge denies reports the page prints", () => {
    const result = classifyAirportFreshnessBadge({
      badgeText: "Waiting for first report",
      reportCount: 10,
    });
    expect(result.state).toBe("contradiction");
    expect(result.resolved).toBe(false);
    expect(result.detail).toContain("Waiting for first report");
  });

  it("accepts a badge that agrees with the reports on the page", () => {
    const result = classifyAirportFreshnessBadge({ badgeText: "Historical", reportCount: 10 });
    expect(result.state).toBe("data");
    expect(result.resolved).toBe(true);
  });

  it("accepts the waiting badge when the page has no reports", () => {
    const result = classifyAirportFreshnessBadge({
      badgeText: "Waiting for first report",
      reportCount: 0,
    });
    expect(result.state).toBe("no-reports");
    expect(result.resolved).toBe(true);
  });

  it("stays quiet when the page renders no badge or no report count", () => {
    expect(classifyAirportFreshnessBadge({ reportCount: 0 }).resolved).toBe(true);
    expect(classifyAirportFreshnessBadge({ badgeText: "Historical" }).resolved).toBe(true);
  });
});

describe("live-web-smoke history contract", () => {
  it("fails when checkpoints render without a history expander", () => {
    const result = classifyHistoryAvailability({ checkpointCount: 5, expanderCount: 0 });
    expect(result.state).toBe("missing");
    expect(result.resolved).toBe(false);
  });

  it("accepts the expander and the no-checkpoint case", () => {
    expect(classifyHistoryAvailability({ checkpointCount: 5, expanderCount: 5 }).resolved).toBe(true);
    expect(classifyHistoryAvailability({ checkpointCount: 0, expanderCount: 0 }).state).toBe("not-applicable");
  });

  it("accepts the chart and explained empty states", () => {
    expect(classifyHistorySurface({ chart: true }).resolved).toBe(true);
    expect(classifyHistorySurface({ empty: true }).resolved).toBe(true);
  });

  it("accepts the honest error and offline states", () => {
    expect(classifyHistorySurface({ error: true }).resolved).toBe(true);
    expect(classifyHistorySurface({ offline: true }).resolved).toBe(true);
  });

  it("fails while the loading skeleton is still visible", () => {
    const result = classifyHistorySurface({ loading: true });
    expect(result.state).toBe("loading");
    expect(result.resolved).toBe(false);
  });

  it("fails a history panel with no terminal state", () => {
    const result = classifyHistorySurface();
    expect(result.state).toBe("blank");
    expect(result.resolved).toBe(false);
  });
});

describe("live-web-smoke dashboard contract", () => {
  it("uses the grouped dashboard's current list contract", () => {
    expect(DASHBOARD_ROW_SELECTOR).toBe('[data-testid="dashboard-list"] li button');
    expect(DASHBOARD_AIRPORT_CARD_SELECTOR).toBe('[data-testid="dashboard-airport-card"]');
  });

  it("recognizes both filtered and no-live-report dashboard states", () => {
    expect(EMPTY_STATE_PATTERNS.airports.test("No airports match “ZZZ”.")).toBe(true);
    expect(EMPTY_STATE_PATTERNS.airports.test("No live wait reports right now")).toBe(true);
  });
});

describe("live-web-smoke dashboard airport rows (P0 grouped dashboard)", () => {
  it("counts airport cards, not the per-airport report CTA buttons", () => {
    const result = classifyDashboardAirportRows({
      airportCardCount: 51,
      buttonCount: 102,
      airportCodes: ["ATL", "SEA", "JFK"],
    });
    expect(result.state).toBe("data");
    expect(result.resolved).toBe(true);
    expect(result.rowCount).toBe(51);
  });

  it("fails when an airport is rendered in more than one section", () => {
    const result = classifyDashboardAirportRows({
      airportCardCount: 4,
      buttonCount: 8,
      airportCodes: ["ATL", "SEA", "ATL", "JFK"],
    });
    expect(result.state).toBe("duplicate");
    expect(result.resolved).toBe(false);
    expect(result.duplicates).toEqual(["ATL"]);
    expect(result.detail).toContain("ATL");
  });

  it("falls back to the legacy row buttons when no airport card is rendered", () => {
    const result = classifyDashboardAirportRows({ airportCardCount: 0, buttonCount: 51 });
    expect(result.state).toBe("data");
    expect(result.resolved).toBe(true);
    expect(result.rowCount).toBe(51);
  });

  it("fails a dashboard with no rows at all", () => {
    const result = classifyDashboardAirportRows();
    expect(result.state).toBe("blank");
    expect(result.resolved).toBe(false);
  });
});

describe("live-web-smoke custom minutes contract", () => {
  it("accepts a value inside the range", () => {
    expect(resolveCustomMinutes("75")).toEqual({
      valid: true,
      empty: false,
      minutes: 75,
      error: null,
    });
  });

  it("rejects an out-of-range value with the inline error copy (never clamps)", () => {
    const result = resolveCustomMinutes("999");
    expect(result.valid).toBe(false);
    expect(result.minutes).toBeNull();
    expect(result.error).toBe("Enter 1\u2013120 minutes");
  });

  it("rejects a non-numeric value", () => {
    expect(resolveCustomMinutes("abc").valid).toBe(false);
    expect(resolveCustomMinutes("abc").error).not.toBeNull();
  });

  it("treats an empty field as empty, not as an error", () => {
    const result = resolveCustomMinutes("");
    expect(result.empty).toBe(true);
    expect(result.error).toBeNull();
  });
});

describe("live-web-smoke PWA manifest contract", () => {
  const convergedManifest = {
    description: REQUIRED_MANIFEST_DESCRIPTION,
    scope: "/",
    theme_color: REQUIRED_MANIFEST_COLOR,
    background_color: REQUIRED_MANIFEST_COLOR,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };

  it("accepts the converged manifest contract", () => {
    const { problems, advisories } = checkManifestIcons(convergedManifest);
    expect(problems).toEqual([]);
    expect(advisories).toEqual([]);
  });

  it("fails a manifest without the maskable icon", () => {
    const { problems } = checkManifestIcons({
      ...convergedManifest,
      icons: convergedManifest.icons.filter(
        (icon) => icon.purpose !== "maskable",
      ),
    });
    expect(problems.join(" ")).toContain("icon-maskable-512.png");
  });

  it("fails a manifest with fewer than four icons", () => {
    const { problems } = checkManifestIcons({
      ...convergedManifest,
      icons: convergedManifest.icons.slice(0, 3),
    });
    expect(problems.join(" ")).toContain("expected at least 4");
  });

  it("fails a manifest without PNG fallbacks", () => {
    const { problems } = checkManifestIcons({
      ...convergedManifest,
      icons: convergedManifest.icons.map((icon) =>
        icon.type === "image/png" ? { ...icon, type: "image/svg+xml" } : icon,
      ),
    });
    expect(problems.join(" ")).toContain("icon-192.png");
    expect(problems.join(" ")).toContain("icon-512.png");
  });

  it("fails a manifest with the wrong installed-app colors", () => {
    const { problems } = checkManifestIcons({
      ...convergedManifest,
      theme_color: "#ffffff",
      background_color: "#ffffff",
    });
    expect(problems.join(" ")).toContain("theme_color must be #0f3a66");
    expect(problems.join(" ")).toContain("background_color must be #0f3a66");
  });

  it("fails a manifest with no icons at all", () => {
    expect(checkManifestIcons({ icons: [] }).problems).toContain("manifest has no icons");
    expect(checkManifestIcons(undefined).problems.length).toBeGreaterThan(0);
  });

  it("requires the deployed four-icon set", () => {
    expect(REQUIRED_MANIFEST_ICONS).toEqual([
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ]);
  });
});

describe("live-web-smoke console-error filter", () => {
  it("ignores the anonymous notification-preferences 401", () => {
    expect(
      isIgnorableConsoleError({
        text: "Failed to load resource: the server responded with a status of 401 (Unauthorized)",
        location: { url: "https://api.test/api/notifications/preferences" },
      }),
    ).toBe(true);
  });

  it("does not ignore a 401 from another endpoint", () => {
    expect(
      isIgnorableConsoleError({
        text: "Failed to load resource: the server responded with a status of 401 (Unauthorized)",
        location: { url: "https://api.test/api/wait-times/report" },
      }),
    ).toBe(false);
  });

  it("ignores the failed resources the dead-link probes cause on purpose", () => {
    for (const url of [
      "https://api.test/api/checkpoints/00000000-0000-4000-8000-000000000000",
      "https://api.test/api/checkpoints/not-a-checkpoint-id/history?hours=6",
      "https://api.test/api/checkpoints/not-a-checkpoint-id/stream",
      "https://api.test/api/airports/ZZZ/wait-stats",
      "https://api.test/api/checkpoints/airport/ZZZ",
    ]) {
      expect(
        isIgnorableConsoleError({
          text: "Failed to load resource: the server responded with a status of 404 (Not Found)",
          location: { url },
        }),
      ).toBe(true);
    }
  });

  it("ignores a designed 400 from an exact dead-link probe", () => {
    expect(
      isDeadLinkProbeRequest(
        "https://api.test/api/checkpoints/not-a-checkpoint-id",
        400,
      ),
    ).toBe(true);
  });

  it("does not ignore a server failure from a dead-link probe path", () => {
    expect(
      isDeadLinkProbeRequest(
        "https://api.test/api/airports/ZZZ/wait-stats",
        500,
      ),
    ).toBe(false);
  });

  it("does not ignore the retired bare unknown-airport path", () => {
    expect(
      isDeadLinkProbeRequest("https://api.test/api/airports/ZZZ", 404),
    ).toBe(false);
  });

  it("does not ignore a 404 from an endpoint the smoke did not probe", () => {
    expect(
      isIgnorableConsoleError({
        text: "Failed to load resource: the server responded with a status of 404 (Not Found)",
        location: { url: "https://api.test/api/checkpoints/real-id" },
      }),
    ).toBe(false);
  });

  it("does not ignore a runtime error", () => {
    expect(
      isIgnorableConsoleError({
        text: "Uncaught TypeError: cannot read properties of undefined",
        location: { url: "https://flyby.test/assets/index.js" },
      }),
    ).toBe(false);
  });
});

describe("live-web-smoke converged-build gate", () => {
  it("accepts the converged bundle markers", () => {
    expect(checkConvergedMarkers({ hasAppFooter: true, hasSearchLink: true }).ok).toBe(true);
  });

  it("rejects a deploy-tree bundle (no app-footer, no /search link)", () => {
    const result = checkConvergedMarkers({ hasAppFooter: false, hasSearchLink: false });
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(2);
  });
});

describe("live-web-smoke touch-target floor (TIR-368)", () => {
  it("accepts controls that are at least 44px with no nested interactive elements", () => {
    const result = classifyTouchTargets({ small: [], nested: [] });
    expect(result.ok).toBe(true);
    expect(result.problems).toHaveLength(0);
  });

  it("fails a control under 44px and names it", () => {
    const result = classifyTouchTargets({
      small: [{ tag: "BUTTON", name: "Close", width: 40, height: 40 }],
      nested: [],
    });
    expect(result.ok).toBe(false);
    expect(result.problems[0]).toContain("Close (40x40)");
  });

  it("fails a control nested inside another control", () => {
    const result = classifyTouchTargets({
      small: [],
      nested: [{ tag: "BUTTON", name: "Report" }],
    });
    expect(result.ok).toBe(false);
    expect(result.problems[0]).toContain("nested interactive");
  });
});

describe("live-web-smoke deployed-build classification", () => {
  it("classifies the converged build", () => {
    const result = classifyDeployedBuild({
      hasAppFooter: true,
      hasSearchLink: true,
      hasDeploySearchTab: false,
    });
    expect(result.kind).toBe("converged");
    expect(result.ok).toBe(true);
    expect(result.advisory).toBeNull();
  });

  it("treats the pre-cutover deploy-tree build as an advisory, not a failure", () => {
    // The required "Live web smoke" context must stay meaningful until M4:
    // red because the cutover has not happened yet would block every PR.
    const result = classifyDeployedBuild({
      hasAppFooter: false,
      hasSearchLink: false,
      hasDeploySearchTab: true,
    });
    expect(result.kind).toBe("deploy-tree");
    expect(result.ok).toBe(true);
    expect(result.advisory).toMatch(/M4/);
  });

  it("fails an unknown build - a green report against an unknown bundle is worse than none", () => {
    const result = classifyDeployedBuild({
      hasAppFooter: false,
      hasSearchLink: false,
      hasDeploySearchTab: false,
    });
    expect(result.kind).toBe("unknown");
    expect(result.ok).toBe(false);
    expect(result.problems.length).toBeGreaterThan(0);
  });
});

describe("live-web-smoke argument parsing", () => {
  it("defaults to the production web origin", () => {
    const config = parseArgs([]);
    expect(config.url).toBe(DEFAULT_URL);
    expect(config.attempts).toBe(3);
    expect(config.requireDeployedContract).toBe(false);
  });

  it("reads the url, attempts and the deployed-contract flag", () => {
    const config = parseArgs([
      "--url",
      "http://127.0.0.1:4173/",
      "--attempts",
      "1",
      "--require-deployed-contract",
    ]);
    expect(config.url).toBe("http://127.0.0.1:4173");
    expect(config.attempts).toBe(1);
    expect(config.requireDeployedContract).toBe(true);
  });

  it("guards against a flag value swallowing the next flag", () => {
    const guarded = parseArgs(["--url", "--attempts", "2"]);
    expect(guarded.url).not.toContain("--attempts");
    expect(guarded.attempts).toBe(2);
  });
});

describe("live-web-smoke wiring (the M4 smoke cannot drift)", () => {
  it("exposes the harness as the root `smoke:live:web` npm script", () => {
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
    expect(pkg.scripts["smoke:live:web"]).toBe(
      "node packages/web/scripts/live-web-smoke.mjs",
    );
  });

  it("ships the harness where the live-smoke.yml DOM step already looks for it", () => {
    // live-smoke.yml (DevOps, PR #121) runs the DOM smoke only when
    // packages/web/scripts/live-web-smoke.mjs exists - the harness has to live
    // there or the required "Live web smoke" context never exercises it.
    expect(
      existsSync(resolve(repoRoot, "packages", "web", "scripts", "live-web-smoke.mjs")),
    ).toBe(true);
    expect(existsSync(resolve(repoRoot, "scripts", "live-smoke.mjs"))).toBe(true);
  });

  it("declares playwright so the harness does not rely on a hoisted transitive copy", () => {
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
    expect(pkg.devDependencies.playwright).toBeDefined();
  });

  it("collects the browser smoke harness test in the e2e vitest run", () => {
    const config = readFileSync(resolve(repoRoot, "packages", "e2e", "vitest.config.ts"), "utf8");
    expect(config).toContain("live-web-smoke.test.ts");
  });
});
