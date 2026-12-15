// A crew reply's TLDR for the phone's house chat and its "done" buzz (step 125):
// at most two short plain lines, cut from the reply itself, no model call.

/** Lines the short version keeps at most, and letters per line. */
export const SHORT_LINES_AT_MOST = 2;
export const SHORT_LINE_LETTERS_AT_MOST = 120;

// The wrap-up a reply ends on: "Did: … / Left: … / Pushed: …", "TLDR: …", "Summary".
const RECAP_START = /^(tl;?dr|summary|recap|wrap-?up|did|done|built|what changed|changed|left|pushed|status|next)\b/i;

function plainLineOf(line: string): string {
  return line
    .replace(/^\s*(?:[-*+>]|#{1,6}|\d+[.)])\s+/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The reply as plain paragraphs of plain lines: code blocks and tables say nothing on a lock screen. */
function paragraphsOf(text: string): string[][] {
  return text
    .replace(/```[\s\S]*?(```|$)/g, "\n\n")
    .split(/\n\s*\n/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .filter((line) => !/^\s*\|/.test(line) && !/^\s*(-{3,}|\*{3,})\s*$/.test(line))
        .map(plainLineOf)
        .filter((line) => line !== ""),
    )
    .filter((lines) => lines.length > 0);
}

function cutLine(line: string): string {
  if (line.length <= SHORT_LINE_LETTERS_AT_MOST) return line;
  const cut = line.slice(0, SHORT_LINE_LETTERS_AT_MOST - 1);
  const atSpace = cut.lastIndexOf(" ");
  return `${(atSpace > SHORT_LINE_LETTERS_AT_MOST * 0.6 ? cut.slice(0, atSpace) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

function firstSentenceOf(line: string): string {
  const end = line.search(/[.!?](\s|$)/);
  return end === -1 ? line : line.slice(0, end + 1);
}

function lastSentenceOf(line: string): string {
  const starts = [...line.matchAll(/[.!?]\s+(?=\S)/g)];
  const last = starts.at(-1);
  return last === undefined ? line : line.slice(last.index + last[0].length);
}

/** The lines of the reply's last recap paragraph, from where the recap starts; null when it has none. */
function recapOf(paragraphs: readonly string[][]): string[] | null {
  for (const paragraph of [...paragraphs].reverse().slice(0, 2)) {
    const start = paragraph.findIndex((line) => RECAP_START.test(line));
    if (start !== -1) return paragraph.slice(start);
  }
  return null;
}

/**
 * A reply's short version: its wrap-up recap when it ends on one, else its first
 * sentence, plus its closing question when it ends asking the owner something.
 */
export function shortOf(text: string): string {
  const paragraphs = paragraphsOf(text);
  if (paragraphs.length === 0) return "";
  const all = paragraphs.flat();
  if (all.length <= SHORT_LINES_AT_MOST && all.every((line) => line.length <= SHORT_LINE_LETTERS_AT_MOST)) return all.join("\n");
  const recap = recapOf(paragraphs);
  if (recap !== null) return recap.slice(0, SHORT_LINES_AT_MOST).map(cutLine).join("\n");
  const opening = firstSentenceOf(all[0]);
  const closing = lastSentenceOf(all.at(-1) ?? "");
  const asks = closing.endsWith("?") && closing !== opening ? closing : null;
  return [opening, ...(asks === null ? [] : [asks])].map(cutLine).join("\n");
}
