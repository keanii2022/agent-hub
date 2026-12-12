import { describe, expect, it } from "vitest";
import * as font from "../../lib/village/engine/font";
import { fitPixelText, lineWidthOf, pixelRunsOf, wrapLetters } from "../../phone/pixel-look.js";

// Step 61h: headings in the village's pixel letters. The page gets the letters
// from the village package, built from font.ts, so the tests hand in font.ts.
const letters = (text: string) => [...text];
const joined = (lines: string[][]) => lines.map((line) => line.join(""));

describe("pixel heading layout", () => {
  it("measures a line the way the village does", () => {
    expect(lineWidthOf(font, 3)).toBe(font.measureText("HUB").width);
    expect(lineWidthOf(font, 0)).toBe(0);
  });

  it("takes the biggest scale that fits on one line", () => {
    const width = font.measureText("HUB").width;
    expect(fitPixelText(font, "HUB", width * 3, [3, 2, 1])).toEqual({ scale: 3, lines: [letters("HUB")] });
    expect(fitPixelText(font, "HUB", width * 3 - 1, [3, 2, 1]).scale).toBe(2);
  });

  it("wraps at the smallest scale, after a hyphen or space when it can, and never past the room", () => {
    const room = lineWidthOf(font, 9);
    const fitted = fitPixelText(font, "approval-desk", room, [2, 1]);
    expect(fitted.scale).toBe(1);
    expect(joined(fitted.lines)).toEqual(["approval-", "desk"]);
    const long = fitPixelText(font, "a-house-name-that-is-exactly-sixty-characters-long-012345678", 120, [1]);
    for (const line of long.lines) expect(lineWidthOf(font, line.length)).toBeLessThanOrEqual(120);
    expect(long.lines.flat().join("")).toBe("a-house-name-that-is-exactly-sixty-characters-long-012345678");
  });

  it("cuts mid-word only when a word is longer than a line, and drops spaces at the ends", () => {
    expect(joined(wrapLetters(letters("abcdefgh"), 3))).toEqual(["abc", "def", "gh"]);
    expect(joined(wrapLetters(letters("pair this phone"), 6))).toEqual(["pair", "this", "phone"]);
    expect(joined(wrapLetters([], 4))).toEqual([""]);
  });

  it("draws each letter's ink from font.ts, as runs along its rows", () => {
    const { width, height, runs } = pixelRunsOf(font, [letters("H")]);
    expect({ width, height }).toEqual({ width: font.GLYPH_WIDTH, height: 7 });
    const drawn = Array.from({ length: height }, () => Array<string>(width).fill("."));
    for (const run of runs) for (let x = run.x; x < run.x + run.width; x += 1) drawn[run.y][x] = "#";
    expect(drawn.map((row) => row.join(""))).toEqual(font.glyphFor("H").slice(0, 7));
  });

  it("is nine rows tall only when a letter has a tail, and draws an unknown letter as the hollow box", () => {
    expect(pixelRunsOf(font, [letters("gy")]).height).toBe(font.GLYPH_HEIGHT);
    const unknown = pixelRunsOf(font, [letters("😀")]);
    const box = pixelRunsOf(font, [["\u0000"]]);
    expect(unknown.runs).toEqual(box.runs);
    expect(font.hasGlyph("😀")).toBe(false);
  });

  it("centres shorter lines under a longer one", () => {
    const { runs } = pixelRunsOf(font, [letters("III"), letters("I")], "center");
    const secondLine = runs.filter((run) => run.y >= font.LINE_HEIGHT);
    expect(Math.min(...secondLine.map((run) => run.x))).toBe(font.GLYPH_WIDTH + font.LETTER_GAP + 1);
  });
});
