// TIR-2145 (P0 Finding 5): collect the user-facing copy of the web app so a
// test can check it against the claim list.
//
// Copy lives in three shapes in this tree:
//   1. JSX text between tags            -> <p>Some promise</p>
//   2. String attributes                 -> aria-label="Some promise"
//   3. Copy fields on objects            -> { headline: 'Some promise' }
//
// Everything else (identifiers, imports, class names, URLs) is not copy and
// must not be scanned: a component called OfflineState is not a claim that
// the app works offline.

import fs from "node:fs";
import path from "node:path";

export interface CopyFinding {
  file: string;
  line: number;
  text: string;
}

// Attributes whose value is shown to a traveler.
const COPY_ATTRIBUTES = [
  "aria-label",
  "title",
  "placeholder",
  "alt",
  "label",
  "description",
  "headline",
  "subhead",
  "body",
  "intro",
  "text",
  "primaryCta",
  "secondaryCta",
  "primaryLabel",
  "secondaryLabel",
  "content",
  "notificationTitle",
  "notificationBody",
];

// Object fields whose value is shown to a traveler.
const COPY_FIELDS = [
  "headline",
  "subhead",
  "body",
  "description",
  "intro",
  "text",
  "title",
  "label",
  "primaryCta",
  "secondaryCta",
  "primaryLabel",
  "secondaryLabel",
  "content",
  "notificationTitle",
  "notificationBody",
  "q",
  "a",
];

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx"]);

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

function lineOf(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source[i] === "\n") line++;
  }
  return line;
}

function collectMatches(
  source: string,
  pattern: RegExp,
  findings: CopyFinding[],
  file: string,
): void {
  const regex = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let match: RegExpExecArray | null;
  while ((match = regex.exec(source)) !== null) {
    const text = (match[1] ?? "").trim();
    if (!text) continue;
    findings.push({ file, line: lineOf(source, match.index), text });
  }
}

function jsxTextPattern(): RegExp {
  // Text between two tags, without expressions.
  return />([^<>{}]+)</g;
}

function attributePattern(): RegExp {
  const attrs = COPY_ATTRIBUTES.join("|");
  return new RegExp(`(?:${attrs})=["']([^"']+)["']`, "gi");
}

function fieldPattern(): RegExp {
  const fields = COPY_FIELDS.join("|");
  return new RegExp(`(?:\\b(?:${fields})\\s*:\\s*)["'\`]([^"'\`]+)["'\`]`, "gi");
}

export function collectSourceCopy(root: string): CopyFinding[] {
  const findings: CopyFinding[] = [];

  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "test-support") continue;
        walk(full);
        continue;
      }
      if (!SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue;
      if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx")) continue;

      const source = stripComments(fs.readFileSync(full, "utf8"));
      const relative = path.relative(root, full).replace(/\\/g, "/");
      collectMatches(source, jsxTextPattern(), findings, relative);
      collectMatches(source, attributePattern(), findings, relative);
      collectMatches(source, fieldPattern(), findings, relative);
    }
  };

  walk(root);
  return findings;
}
