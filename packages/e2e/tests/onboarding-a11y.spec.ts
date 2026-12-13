import { test, expect, type Page } from "@playwright/test";

/**
 * TIR-1937: the first-run onboarding had never been audited in a browser, so
 * the unit tests could not see that the Retry control was 31.7px wide, that
 * the disabled CTA's label sat at 1.56:1, or that the primary CTA dropped to
 * 4.31:1 while hovered.
 *
 * This spec measures the rendered flow - real geometry, real composited
 * colours - so the company standards (44 x 44 px targets, 4.5:1 text) are
 * enforced in a browser rather than inferred from class names.
 *
 * It deliberately does NOT use the shared fixture (which seeds the onboarding
 * key): these specs need a genuinely fresh browser.
 */

const MIN_TARGET_PX = 44;
const MIN_TEXT_CONTRAST = 4.5;

/** Relative luminance / contrast, computed in the page from rendered colours. */
const CONTRAST_PROBE = () => {
  const parse = (value: string) => {
    const match = value.match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const parts = match[1].split(",").map((n) => parseFloat(n.trim()));
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const blend = (fg: any, bg: any) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });
  const luminance = ({ r, g, b }: any) => {
    const channel = (v: number) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const ratio = (a: any, b: any) => {
    const l1 = luminance(a);
    const l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const effectiveOpacity = (el: Element) => {
    let node: Element | null = el;
    let opacity = 1;
    while (node && node !== document.documentElement) {
      const value = parseFloat(getComputedStyle(node).opacity);
      if (!Number.isNaN(value)) opacity *= value;
      node = node.parentElement;
    }
    return opacity;
  };

  const effectiveBackground = (el: Element) => {
    let node: Element | null = el;
    const stack: any[] = [];
    while (node && node !== document.documentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor);
      if (bg && bg.a > 0) {
        stack.push(bg);
        if (bg.a === 1) break;
      }
      node = node.parentElement;
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = stack.length - 1; i >= 0; i -= 1) base = blend(stack[i], base);
    return base;
  };

  const gradientStops = (el: Element) => {
    const image = getComputedStyle(el).backgroundImage;
    if (!image || image === "none") return [];
    return (image.match(/rgba?\([^)]+\)/g) || []).map(parse).filter(Boolean) as any[];
  };

  // The worst contrast of a text node against every surface it sits on. The
  // text is composited against each surface (gradient stops included), which
  // is what a screen actually shows.
  const textContrast = (el: Element) => {
    const style = getComputedStyle(el);
    const fgRaw = parse(style.color);
    if (!fgRaw) return null;
    const opacity = effectiveOpacity(el);
    const background = effectiveBackground(el);
    const stops = gradientStops(el);
    const surfaces = stops.length
      ? stops.map((stop: any) => blend({ ...stop, a: stop.a * opacity }, background))
      : [background];
    let worst = Infinity;
    for (const surface of surfaces) {
      const fg = blend({ ...fgRaw, a: fgRaw.a * opacity }, surface);
      worst = Math.min(worst, ratio(fg, surface));
    }
    const size = parseFloat(style.fontSize);
    const bold = Number(style.fontWeight) >= 700;
    const large = size >= 24 || (size >= 18.66 && bold);
    return { ratio: Math.round(worst * 100) / 100, required: large ? 3 : 4.5 };
  };

  const visible = (el: Element) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      Number(style.opacity) > 0
    );
  };

  const targets = Array.from(
    document.querySelectorAll(
      'button, a[href], input, select, textarea, [role="option"], [role="button"]',
    ),
  )
    .filter(visible)
    .map((el) => {
      const rect = el.getBoundingClientRect();
      const label = (el.getAttribute("aria-label") || el.textContent || el.tagName)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
      return {
        label,
        w: Math.round(rect.width * 10) / 10,
        h: Math.round(rect.height * 10) / 10,
        small: rect.width < 44 || rect.height < 44,
      };
    });

  const texts: { text: string; ratio: number; required: number }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const raw = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (!raw) continue;
    const el = node.parentElement;
    if (!el || !visible(el)) continue;
    const contrast = textContrast(el);
    if (!contrast) continue;
    texts.push({ text: raw.slice(0, 60), ...contrast });
  }

  return {
    targets,
    texts,
    nested: document.querySelectorAll("button button, button a, a button, a a").length,
  };
};

async function probe(page: Page) {
  return page.evaluate(CONTRAST_PROBE);
}

async function openFlow(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Know before you go." }),
  ).toBeVisible({ timeout: 15_000 });
}

test.describe("First-run onboarding accessibility (TIR-1937)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("every control on the airport picker is at least 44 x 44 px", async ({
    page,
  }) => {
    await openFlow(page);
    await page.getByRole("button", { name: "Get Started" }).first().click();
    await page.getByRole("button", { name: /Allow location access/ }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your airport" }),
    ).toBeVisible({ timeout: 15_000 });

    // The empty-results state is where the Retry control lives.
    await page
      .getByRole("combobox", { name: "Search airports by code or city" })
      .fill("ZZZZ");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

    const { targets } = await probe(page);
    const small = targets.filter((t) => t.small);
    expect(small).toEqual([]);
  });

  test("the airport picker labels clear 4.5:1, disabled CTA included", async ({
    page,
  }) => {
    await openFlow(page);
    await page.getByRole("button", { name: "Get Started" }).first().click();
    await page.getByRole("button", { name: /Allow location access/ }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your airport" }),
    ).toBeVisible({ timeout: 15_000 });

    const { texts } = await probe(page);
    const failing = texts.filter((t) => t.ratio < t.required);
    expect(failing).toEqual([]);
  });

  test("the primary CTA label clears 4.5:1 while it is hovered", async ({
    page,
  }) => {
    await openFlow(page);

    const cta = page.getByRole("button", { name: "Get Started" }).first();
    await cta.hover();
    await page.waitForTimeout(300);

    const { texts } = await probe(page);
    const failing = texts.filter((t) => t.ratio < t.required);
    expect(failing).toEqual([]);
  });

  test("the onboarding has no nested interactive elements", async ({ page }) => {
    await openFlow(page);

    const { nested } = await probe(page);
    expect(nested).toBe(0);
  });
});
