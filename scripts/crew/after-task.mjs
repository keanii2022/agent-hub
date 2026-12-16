// After every task (Keani's constant training): a crew member ends its final
// reply with plain lines, and the hub files them on the member's own shelf.
// Most of the crew has no write tool (Big Bro, Mello, Jig, Neo), so asking them
// to append to used.jsonl themselves meant nothing was ever logged and no
// lesson could earn its rule. Plain Node with no loader: the crew hook
// (SubagentStop) and the house-chat carrier both load it.
//
//   USED: <lesson or rule> | <what it changed on this job>
//   LESSON: <what this job taught me, one plain line>

import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const LINE_LETTERS_AT_MOST = 300;
const LINES_AT_MOST = 3;
const USED_LINE = /^\s*(?:[-*]\s*)?\**USED\**:\s*(.+)$/gm;
const LESSON_LINE = /^\s*(?:[-*]\s*)?\**LESSON\**:\s*(.+)$/gm;
const NOTHING = /^(none|nothing|n\/a|-)\.?$/i;

const cleaned = (text) => text.replace(/`/g, "").replace(/\s+/g, " ").trim().slice(0, LINE_LETTERS_AT_MOST);

/** The USED and LESSON lines in a reply; "none" and empty lines don't count. */
export function afterTaskOf(reply) {
  if (typeof reply !== "string") return { used: [], lessons: [] };
  const used = [...reply.matchAll(USED_LINE)]
    .map((match) => cleaned(match[1]))
    .filter((line) => line !== "" && !NOTHING.test(line))
    .slice(0, LINES_AT_MOST)
    .flatMap((line) => {
      const bar = line.search(/\s[|—]\s|\s-\s/);
      const lesson = (bar < 0 ? line : line.slice(0, bar)).trim();
      const how = bar < 0 ? "" : line.slice(bar).replace(/^\s[|—-]\s/, "").trim();
      return lesson === "" ? [] : [{ lesson, how }];
    });
  const lessons = [...reply.matchAll(LESSON_LINE)]
    .map((match) => cleaned(match[1]))
    .filter((line) => line !== "" && !NOTHING.test(line))
    .slice(0, LINES_AT_MOST);
  return { used, lessons };
}

/** A crew member's own shelf name: lowercase file names only, so a reply can't steer the write elsewhere. */
const isMember = (agent) => typeof agent === "string" && /^[a-z][a-z0-9-]*$/.test(agent);

/**
 * Files a reply's lines on the member's shelf: USED in used.jsonl (what earns
 * a candidate its rule), LESSON in jobs.jsonl (read at the next school run).
 * Only for a member whose shelf already exists. Returns how many lines it kept.
 * `runId` is the crew.json run, kept on each USED line so the job still proves
 * a goal step after crew.json trims that run from its history.
 * @param {string | null} [runId]
 */
export function saveAfterTask(schoolFolder, agent, project, reply, now = new Date(), runId = null) {
  if (!isMember(agent)) return 0;
  const shelf = join(schoolFolder, agent);
  if (!existsSync(shelf)) return 0;
  const { used, lessons } = afterTaskOf(reply);
  const at = now.toISOString();
  const place = typeof project === "string" && project !== "" ? project : null;
  const run = typeof runId === "string" && runId !== "" ? { run: runId } : {};
  mkdirSync(shelf, { recursive: true });
  for (const line of used) appendFileSync(join(shelf, "used.jsonl"), `${JSON.stringify({ at, lesson: line.lesson, rule: "", how: line.how, project: place, result: null, ...run })}\n`);
  for (const lesson of lessons) appendFileSync(join(shelf, "jobs.jsonl"), `${JSON.stringify({ at, project: place, lesson })}\n`);
  return used.length + lessons.length;
}
