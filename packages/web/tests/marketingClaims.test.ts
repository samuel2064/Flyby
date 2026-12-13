import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BANNED_MARKETING_CLAIMS,
  findBannedMarketingClaims,
} from "../src/test-support/marketingClaims";
import { collectSourceCopy } from "../src/test-support/copyCollector";

// TIR-2145 (P0 Finding 5): the app must not promise what it cannot deliver.
//
// The prod tree promised a Premium tier with a price and a trial, spike
// alerts, an ad-free live map, journey planning, lane picking and an offline
// report queue. None of those ship. This test pins the claim set in CI so
// the copy cannot quietly come back - it scans the source copy of every web
// surface, not just the pages a unit test happens to render.

const here = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(here, "..", "src");
const repoRoot = path.resolve(here, "..", "..", "..");

function readListing(file: string): string {
  return fs.readFileSync(path.join(repoRoot, file), "utf8");
}

// The README lists what is planned as well as what ships, so the planned
// section is cut before the scan - a claim under "not shipped" is not an
// advertisement.
function shippedReadme(): string {
  const readme = readListing("README.md");
  const plannedAt = readme.indexOf("### Planned (not shipped)");
  return plannedAt === -1 ? readme : readme.slice(0, plannedAt);
}

describe("marketing claims", () => {
  it("has no claim the product cannot deliver in the web source copy", () => {
    const copy = collectSourceCopy(srcRoot);
    const offenders: string[] = [];

    for (const finding of copy) {
      for (const claim of findBannedMarketingClaims(finding.text)) {
        offenders.push(
          `${finding.file}:${finding.line} promises "${claim}": ${finding.text.slice(0, 120)}`,
        );
      }
    }

    expect(offenders).toEqual([]);
  });

  it("keeps the shipped alert surfaces honest", () => {
    const copy = collectSourceCopy(srcRoot);
    const all = copy.map((f) => f.text).join("\n").toLowerCase();

    // No CTA may promise an alert the app cannot deliver.
    expect(all).not.toContain("notify me when the wait exceeds");
    expect(all).not.toContain("get alerted when waits spike");
    expect(all).not.toContain("allow alerts");
    // No paid tier, price or payment processor.
    expect(all).not.toContain("premium");
    expect(all).not.toContain("$4.99");
    expect(all).not.toContain("stripe");
  });

  it("states plainly that push alerts are unavailable where alerts are set", () => {
    const copy = collectSourceCopy(srcRoot);
    const notice = copy.filter((f) => f.text.includes("not available in this release"));
    expect(notice.length).toBeGreaterThan(0);
  });

  it("keeps the claim list itself meaningful", () => {
    expect(BANNED_MARKETING_CLAIMS).toContain("premium");
    expect(BANNED_MARKETING_CLAIMS).toContain("spike alert");
    expect(BANNED_MARKETING_CLAIMS).toContain("live map");
  });
});

describe("marketing claims on the listing surfaces", () => {
  it("keeps the install listing, the install page and the READMEs honest", () => {
    const surfaces: Array<[string, string]> = [
      ["packages/web/public/manifest.json", readListing("packages/web/public/manifest.json")],
      ["packages/web/index.html", readListing("packages/web/index.html")],
      ["packages/web/README.md", readListing("packages/web/README.md")],
      ["README.md", shippedReadme()],
    ];

    const offenders: string[] = [];
    for (const [file, text] of surfaces) {
      for (const claim of findBannedMarketingClaims(text)) {
        offenders.push(`${file} promises "${claim}"`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
