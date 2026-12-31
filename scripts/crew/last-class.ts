// What came of a crew member's last class (step 189), for the Classroom: the
// lesson they wrote down, what they made, or that nothing was saved. Read from
// their own shelf, so it's only ever what's really there (H10).

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { entriesOf, filesUnder } from "../../lib/crew/library";
import type { JobEndEntry } from "../hub/job-ends";
import { lessonTitleOf } from "../hub/whiteboard";

const LEARNED_LETTERS_AT_MOST = 240;
/** The class writes its turn down a moment after the clock starts it. */
const START_LAG_MS = 2 * 60 * 1000;
const PLAIN_EXTENSION = /\.[a-z0-9]+$/i;

export type LastClass = { at: string; saved: boolean; title: string | null; learned: string | null; made: string[]; why: string | null };

/** The lesson's opening sentences, without its title, sources or the line on who it helps. */
function openingOf(entry: string): string | null {
  const body = entry
    .split("\n")
    .slice(1)
    .filter((line) => !/^Title:/.test(line))
    .join("\n")
    .split(/\n(?:Sources|Helps the operation):/)[0]
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (body === "") return null;
  let kept = "";
  for (const sentence of body.split(/(?<=[.!?])\s+(?=[A-Z"'])/)) {
    if (kept !== "" && kept.length + sentence.length > LEARNED_LETTERS_AT_MOST) break;
    kept = `${kept} ${sentence}`.trim();
  }
  return kept.length <= LEARNED_LETTERS_AT_MOST * 1.5 ? kept : `${kept.slice(0, LEARNED_LETTERS_AT_MOST).replace(/\s+\S*$/, "")}…`;
}

function madeSince(folder: string, sinceMs: number): string[] {
  const names = filesUnder(folder, "creations", "creation")
    .filter((file) => file.changedMs >= sinceMs)
    // The picture a Blender script renders sits beside it under the same name: one piece, not two.
    .map((file) => file.path.split("/").at(-1)!.replace(PLAIN_EXTENSION, "").replace(/[-_]+/g, " "));
  return [...new Set(names)];
}

/** Null when they never had a class, or when the newest one is still going. */
export function lastClassOf(schoolFolder: string, member: string, lastAt: string | undefined, goingSince: string | null, ends: readonly JobEndEntry[] = []): LastClass | null {
  if (lastAt === undefined) return null;
  const since = Date.parse(lastAt);
  if (goingSince !== null && since >= Date.parse(goingSince)) return null;
  const folder = join(schoolFolder, member);
  const log = join(folder, "learned.md");
  const wrote = existsSync(log) && statSync(log).mtimeMs >= since ? entriesOf(readFileSync(log, "utf8")).at(-1) : undefined;
  const made = madeSince(folder, since);
  const saved = wrote !== undefined || made.length > 0;
  const end = ends.find((each) => each.job.kind === "script" && since >= Date.parse(each.startedAt) && since - Date.parse(each.startedAt) < START_LAG_MS);
  return {
    at: lastAt,
    saved,
    title: wrote === undefined ? null : lessonTitleOf(wrote.text),
    learned: wrote === undefined ? null : openingOf(wrote.text),
    made,
    why: saved || end?.how !== "failed" ? null : end.words,
  };
}
