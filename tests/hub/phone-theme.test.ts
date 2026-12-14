import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, THEMES, rainbowOf, themeOf } from "../../phone/theme.js";

describe("phone themes", () => {
  it("keeps a known saved theme and falls back to Rainbow for anything else", () => {
    expect(themeOf("matrix")).toBe("matrix");
    expect(DEFAULT_THEME).toBe("rainbow");
    for (const saved of [null, undefined, "", "neon", "__proto__", "toString", 3]) expect(themeOf(saved)).toBe("rainbow");
  });

  it("offers the six themes", () => {
    expect(Object.values(THEMES).map((theme) => theme.name)).toEqual(["Rainbow", "Matrix", "Synthwave", "Ice", "Ember", "Mono"]);
  });

  it("makes a rainbow that loops back to its first colour", () => {
    for (const id of Object.keys(THEMES)) {
      const first = THEMES[id as keyof typeof THEMES].stops[0];
      expect(rainbowOf(id)).toMatch(new RegExp(`^linear-gradient\\(90deg, ${first}, .*, ${first}\\)$`));
    }
  });
});
