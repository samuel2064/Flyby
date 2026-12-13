import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Every SVG path in the app must be valid path data.
 *
 * A malformed arc (the airport-selected checkmark shipped with
 * "a1 0 01-1.414 0") renders as a broken graphic and logs a browser console
 * error. Because the onboarding flow never rendered, that bug was invisible.
 * jsdom does not validate path data, so this checks the grammar itself.
 */

const SRC_DIR = join(__dirname, "..", "src");

function collectTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsxFiles(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function collectPathData(): Array<{ file: string; d: string }> {
  const found: Array<{ file: string; d: string }> = [];
  for (const file of collectTsxFiles(SRC_DIR)) {
    const source = readFileSync(file, "utf8");
    // `d` must not be preceded by a word character (excludes id=, data-testid=).
    const patterns = [
      /(?<![\w$])d="([^"]{4,600})"/g,
      /(?<![\w$])d:'([^']{4,600})'/g,
      /(?<![\w$])d=\{`([^`]{4,600})`\}/g,
    ];
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) {
        if (/^[MmZzLlHhVvCcSsQqTtAa]/.test(match[1])) {
          found.push({ file: file.slice(SRC_DIR.length + 1), d: match[1] });
        }
      }
    }
  }
  return found;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const COMMANDS = "MmZzLlHhVvCcSsQqTtAa";

/**
 * Validate SVG path data per the SVG 1.1 path grammar. The important part is
 * the arc command: its flags are single characters that may be packed
 * together ("011" = rot 0, large-arc 1, sweep 1), so a zero radius or a
 * misplaced flag is easy to write and easy to miss.
 */
function validatePathData(d: string): string | null {
  let i = 0;
  let command = "";

  const skipSeparators = () => {
    while (i < d.length && /[\s,]/.test(d[i])) i++;
  };

  const readNumber = (): string | null => {
    skipSeparators();
    const match = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(d.slice(i));
    if (!match) return null;
    i += match[0].length;
    return match[0];
  };

  // Arc flags are exactly one character, and two of them may be packed.
  const readFlag = (): string | null => {
    skipSeparators();
    const ch = d[i];
    if (ch !== "0" && ch !== "1") return null;
    i += 1;
    return ch;
  };

  const argCounts: Record<string, number> = {
    M: 2,
    L: 2,
    T: 2,
    H: 1,
    V: 1,
    C: 6,
    S: 4,
    Q: 4,
    A: 7,
    Z: 0,
  };

  while (i < d.length) {
    skipSeparators();
    if (i >= d.length) break;

    const ch = d[i];
    if (COMMANDS.includes(ch)) {
      command = ch;
      i += 1;
    } else if (!command) {
      return `path data starts with "${ch}" instead of a command`;
    } else if (!/[0-9.+-]/.test(ch)) {
      return `unexpected character "${ch}"`;
    }

    const upper = command.toUpperCase();
    const relative = command !== upper;
    if (upper === "Z") {
      continue;
    }

    if (upper === "A") {
      const rx = readNumber();
      const ry = readNumber();
      const rot = readNumber();
      if (rx === null || ry === null || rot === null) {
        return `arc command is missing parameters`;
      }
      if (Number(rx) === 0 || Number(ry) === 0) {
        return `arc command has a zero radius (rx=${rx}, ry=${ry})`;
      }
      if (readFlag() === null) return `arc large-arc flag is not 0 or 1`;
      if (readFlag() === null) return `arc sweep flag is not 0 or 1`;
      if (readNumber() === null) return `arc command is missing its endpoint`;
      if (readNumber() === null) return `arc command is missing its endpoint`;
      continue;
    }

    const count = argCounts[upper];
    if (count === undefined) return `unknown command "${command}"`;
    for (let n = 0; n < count; n++) {
      if (readNumber() === null) {
        return `command "${command}" is missing an argument`;
      }
    }
    void relative;
  }

  return null;
}

describe("SVG path data", () => {
  const paths = collectPathData();

  it("finds the SVG paths in the app", () => {
    expect(paths.length).toBeGreaterThan(10);
  });

  it("uses only valid path data", () => {
    const problems = paths
      .map((entry) => ({ ...entry, error: validatePathData(entry.d) }))
      .filter((entry) => entry.error !== null);

    expect(
      problems.map((p) => `${p.file}: ${p.error}\n  d="${p.d}"`),
    ).toEqual([]);
  });

  it("rejects the malformed checkmark that shipped in the airport picker", () => {
    // Negative control: the validator must actually catch the bug it guards.
    const malformed =
      "M16.707 5.293a1 1 0 010 1.414l-8 8a1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z";
    expect(validatePathData(malformed)).toMatch(/zero radius|flag/);

    const corrected = malformed.replace("a1 0 01-1.414 0", "a1 1 0 01-1.414 0");
    expect(validatePathData(corrected)).toBeNull();
  });

  it("accepts packed arc flags", () => {
    // "011" = rotation 0, large-arc 1, sweep 1 - legal packed form.
    expect(validatePathData("M0 0a1 1 0 011 0")).toBeNull();
  });
});
