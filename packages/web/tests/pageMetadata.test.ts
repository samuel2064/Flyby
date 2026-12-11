import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findBannedClaims } from "./bannedClaims";

// P2 Finding 24 (TIR-2022): page metadata must be accurate and brand-correct.
// Installed-app chrome uses the dark brand shade (#0f3a66) while the primary
// interface ramp remains #0b72d9. The installed-app color must match across
// index.html, the static manifest and the VitePWA-generated manifest, and
// social cards need a real image.

const WEB_ROOT = join(__dirname, "..");
const BRAND = "#0f3a66";

const indexHtml = readFileSync(join(WEB_ROOT, "index.html"), "utf8");
const manifestJson = JSON.parse(
  readFileSync(join(WEB_ROOT, "public", "manifest.json"), "utf8"),
);
const viteConfig = readFileSync(join(WEB_ROOT, "vite.config.ts"), "utf8");

function metaContent(html: string, attr: string, key: string): string | null {
  const re = new RegExp(`<meta[^>]*${attr}="${key}"[^>]*content="([^"]*)"`, "i");
  const m = html.match(re);
  return m ? m[1] : null;
}

describe("page metadata (TIR-2022, P2 Finding 24)", () => {
  it("uses the installed-app brand color in index.html, manifest.json and the PWA config", () => {
    expect(metaContent(indexHtml, "name", "theme-color")).toBe(BRAND);
    expect(manifestJson.theme_color).toBe(BRAND);
    expect(manifestJson.background_color).toBe(BRAND);
    expect(viteConfig).toContain(`theme_color: '${BRAND}'`);
    expect(viteConfig).toContain(`background_color: '${BRAND}'`);
    expect(indexHtml).not.toContain("#0ea5e9");
    expect(viteConfig).not.toContain("#0ea5e9");
  });

  it("ships the four-icon PWA contract with a maskable PNG", () => {
    expect(manifestJson.scope).toBe("/");
    expect(manifestJson.icons).toHaveLength(4);
    expect(manifestJson.icons).toContainEqual({
      src: "/icon-192.png",
      sizes: "192x192",
      type: "image/png",
      purpose: "any",
    });
    expect(manifestJson.icons).toContainEqual({
      src: "/icon-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "any",
    });
    expect(manifestJson.icons).toContainEqual({
      src: "/icon-maskable-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    });
  });

  it("ships a title and description", () => {
    expect(indexHtml).toMatch(/<title>[^<]+<\/title>/);
    expect(metaContent(indexHtml, "name", "description")).toBeTruthy();
  });

  it("ships complete Open Graph and Twitter card tags with an absolute image", () => {
    for (const key of ["og:title", "og:description", "og:type", "og:url", "og:image"]) {
      expect(metaContent(indexHtml, "property", key)).toBeTruthy();
    }
    expect(metaContent(indexHtml, "name", "twitter:card")).toBeTruthy();
    expect(metaContent(indexHtml, "name", "twitter:image")).toMatch(/^https:\/\//);
    expect(metaContent(indexHtml, "property", "og:image")).toMatch(/^https:\/\//);
  });

  it("contains no banned marketing claims in metadata or manifest", () => {
    expect(findBannedClaims(indexHtml)).toEqual([]);
    expect(findBannedClaims(manifestJson.description)).toEqual([]);
  });
});
