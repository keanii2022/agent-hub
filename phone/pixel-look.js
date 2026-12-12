// Pixel-letter headings (step 61h): where each pixel of a heading goes, in the
// village's own 5x9 letters. The letters come in as `font`: the village engine
// on the page, lib/village/engine/font.ts in the tests, so there is one copy of
// them. No page here, so vitest can load it.

/** Rows 8 and 9 hold only tails (g, p, y), so text without any is drawn 7 rows tall. */
const CAP_ROWS = 7;
/** A long name wraps after one of these when it can, mid-word only when it must. */
const BREAK_AFTER = new Set([" ", "-", "_", "/", ".", "·"]);

export function lineWidthOf(font, letterCount) {
  return letterCount === 0 ? 0 : letterCount * (font.GLYPH_WIDTH + font.LETTER_GAP) - font.LETTER_GAP;
}

/** `letters` (one string per letter) cut into lines of at most `perLine`, without spaces at either end. */
export function wrapLetters(letters, perLine) {
  const most = Math.max(1, perLine);
  const lines = [];
  let rest = letters;
  while (rest.length > most) {
    let cut = most;
    for (let at = most; at > 1; at -= 1) {
      if (BREAK_AFTER.has(rest[at - 1])) {
        cut = at;
        break;
      }
    }
    lines.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  lines.push(rest);
  return lines.map(withoutSpacesAround).filter((line, index, all) => line.length > 0 || all.length === 1);
}

function withoutSpacesAround(line) {
  let start = 0;
  let end = line.length;
  while (start < end && line[start] === " ") start += 1;
  while (end > start && line[end - 1] === " ") end -= 1;
  return line.slice(start, end);
}

/**
 * The scale and lines `text` is drawn at in `room` CSS pixels: the biggest of
 * `scales` (biggest first) that holds it on one line, else wrapped at the smallest.
 */
export function fitPixelText(font, text, room, scales) {
  const letters = [...text];
  for (const scale of scales) {
    if (lineWidthOf(font, letters.length) * scale <= room) return { scale, lines: [letters] };
  }
  const scale = scales[scales.length - 1];
  const perLine = Math.floor((room / scale + font.LETTER_GAP) / (font.GLYPH_WIDTH + font.LETTER_GAP));
  return { scale, lines: wrapLetters(letters, perLine) };
}

/**
 * The drawn pixels of `lines` as runs along each row ({ x, y, width }, in font
 * pixels), and the box they fill. Lines are centred when `align` is "center".
 */
export function pixelRunsOf(font, lines, align = "start") {
  const glyphLines = lines.map((line) => line.map((letter) => font.glyphFor(letter)));
  const hasTail = glyphLines.some((line) => line.some((glyph) => glyph.slice(CAP_ROWS).some((row) => row.includes("#"))));
  const rows = hasTail ? font.GLYPH_HEIGHT : CAP_ROWS;
  const width = Math.max(...lines.map((line) => lineWidthOf(font, line.length)));
  const height = (lines.length - 1) * font.LINE_HEIGHT + rows;
  const runs = [];
  glyphLines.forEach((glyphs, lineIndex) => {
    const left = align === "center" ? Math.floor((width - lineWidthOf(font, glyphs.length)) / 2) : 0;
    glyphs.forEach((glyph, letterIndex) => {
      const x = left + letterIndex * (font.GLYPH_WIDTH + font.LETTER_GAP);
      glyph.slice(0, rows).forEach((row, rowIndex) => {
        for (const run of row.matchAll(/#+/g)) runs.push({ x: x + run.index, y: lineIndex * font.LINE_HEIGHT + rowIndex, width: run[0].length });
      });
    });
  });
  return { width, height, runs };
}
