import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Step 61b: what Chromium can't show about the phone page's stylesheet. It has
// no notch, so the safe-area insets are read from the CSS itself.
const css = readFileSync(join(__dirname, "..", "..", "..", "phone", "phone.css"), "utf8");
const html = readFileSync(join(__dirname, "..", "..", "..", "phone", "index.html"), "utf8");

function ruleOf(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  expect(at, `no rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
}

describe("the phone page's stylesheet", () => {
  it("pads every screen by all four safe-area insets, and the page opts into them", () => {
    const padding = /padding:\s*([^;]+);/.exec(ruleOf(".screen"))?.[1] ?? "";
    for (const side of ["top", "right", "bottom", "left"]) expect(padding).toContain(`env(safe-area-inset-${side})`);
    expect(html).toMatch(/viewport-fit=cover/);
  });

  it("sizes screens by the dynamic viewport, so Safari's bars don't hide the composer", () => {
    expect(ruleOf(".screen")).toMatch(/height:\s*100dvh/);
  });

  it("turns off every animation, on ::before and ::after too, for reduced motion", () => {
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/animation:\s*none\s*!important/);
    const animatedPseudo = [...css.matchAll(/([^{}]*::?(before|after))\s*{[^}]*animation:/g)].map((match) => match[2]);
    for (const pseudo of new Set(animatedPseudo)) expect(reduced.split("{")[1]).toContain(`::${pseudo}`);
  });

  it("keeps the composer's text at 16px or more, so iOS doesn't zoom in on focus", () => {
    expect(Number(/font-size:\s*(\d+)px/.exec(ruleOf(".composer textarea"))?.[1])).toBeGreaterThanOrEqual(16);
  });

  it("gives every button a 44px floor", () => {
    expect(ruleOf("button")).toMatch(/min-width:\s*44px/);
    expect(ruleOf("button")).toMatch(/min-height:\s*44px/);
  });
});
