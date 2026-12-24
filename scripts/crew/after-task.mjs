// After every task (Keani's constant training): a crew member ends its final
// reply with plain lines, and the hub files them on the member's own shelf.
// Most of the crew has no write tool (Big Bro, Mello, Jig, Neo), so asking them
// to append to used.jsonl themselves meant nothing was ever logged and no
// lesson could earn its rule. Plain Node with no loader: the crew hook
// (SubagentStop) and the house-chat carrier both load it.
//
//   USED: <lesson or rule> | <what it changed on this job>
//   LESSON: <what this job taught me, one plain line>
//
// Each USED line also keeps the job's type and whether it needed a fix, so a
// lesson is only "had" once it worked on different kinds of jobs without
// Keani correcting it (the early-grades mastery rule).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appendLinesLocked } from "./safe-write.mjs";

const LINE_LETTERS_AT_MOST = 300;
const LINES_AT_MOST = 3;
const USED_LINE = /^\s*(?:[-*]\s*)?\**USED\**:\s*(.+)$/gm;
const LESSON_LINE = /^\s*(?:[-*]\s*)?\**LESSON\**:\s*(.+)$/gm;
const NOTHING = /^(none|nothing|n\/a|-)\.?$/i;
const STARTS_WITH_NOTHING = /^(none|nothing|n\/a)(?![a-z0-9])/i;

/** True when a USED line's "what it changed" says nothing changed: the lesson was named, not used. */
export function changedNothing(how) {
  return typeof how === "string" && STARTS_WITH_NOTHING.test(how.trim());
}

const cleaned = (text) => text.replace(/`/g, "").replace(/\s+/g, " ").trim().slice(0, LINE_LETTERS_AT_MOST);

/** The USED and LESSON lines in a reply; empty lines and ones that say nothing changed don't count. */
export function afterTaskOf(reply) {
  if (typeof reply !== "string") return { used: [], lessons: [] };
  const used = [...reply.matchAll(USED_LINE)]
    .map((match) => cleaned(match[1]))
    .filter((line) => line !== "" && !NOTHING.test(line))
    .flatMap((line) => {
      const bar = line.search(/\s[|—]\s|\s-\s/);
      const lesson = (bar < 0 ? line : line.slice(0, bar)).trim();
      const how = bar < 0 ? "" : line.slice(bar).replace(/^\s[|—-]\s/, "").trim();
      return lesson === "" || NOTHING.test(lesson) || changedNothing(how) ? [] : [{ lesson, how }];
    })
    .slice(0, LINES_AT_MOST);
  const lessons = [...reply.matchAll(LESSON_LINE)]
    .map((match) => cleaned(match[1]))
    .filter((line) => line !== "" && !NOTHING.test(line))
    .slice(0, LINES_AT_MOST);
  return { used, lessons };
}

/**
 * The kind of work, from the run's task words: the first kind whose words
 * appear, in this order, else "general". Order matters: "review the tests" is
 * a review, "fix the build" a fix.
 */
const JOB_KINDS = [
  ["review", /\b(review|audit|second look)/],
  ["testing", /\b(test|qa\b)/],
  ["research", /\b(research|look up|find out|investigate|compare)/],
  ["planning", /\b(plan|scope|break down|estimate)/],
  ["design", /\b(design|layout|screen|style|copy|wording)/],
  ["writing", /\b(write up|draft|email|post|summar)/],
  ["fix", /\b(fix|bug|debug|broken)/],
  ["build", /\b(build|add|make|implement|wire|step)/],
];

/** @param {unknown} task */
export function jobTypeOf(task) {
  const words = typeof task === "string" ? task.toLowerCase() : "";
  return JOB_KINDS.find(([, pattern]) => pattern.test(words))?.[0] ?? "general";
}

/** Two uses are different jobs when the kind of work or the project differs. */
export function jobKeyOf(jobType, project) {
  return `${jobType || "general"} on ${project || "no project"}`;
}

/** Keani's notes that send work back or correct it; a note on a go is not a fix. */
const FIX_STAMPS = new Set(["edit", "no", "note"]);
/** A note on the same project this close to the job is tied to it: before it (the job was the rework) or after it (the job got sent back). */
export const FIX_NOTE_WITHIN_MS = 24 * 60 * 60 * 1000;

/** The member's notes from Keani (feedback.jsonl) that count as a fix: at, project. */
export function fixNotesIn(shelf) {
  const path = join(shelf, "feedback.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").flatMap((line) => {
    try {
      const note = JSON.parse(line);
      return typeof note?.at === "string" && typeof note.project === "string" && FIX_STAMPS.has(note.stamp) ? [{ at: note.at, project: note.project }] : [];
    } catch {
      return [];
    }
  });
}

/** True when a fix note on the same project landed within a day of `at`. A job with no project can't be tied to a note. */
export function neededFixOf(at, project, notes) {
  const atMs = Date.parse(at);
  if (typeof project !== "string" || project === "" || !Number.isFinite(atMs)) return false;
  return notes.some((note) => note.project === project && Math.abs(Date.parse(note.at) - atMs) <= FIX_NOTE_WITHIN_MS);
}

/**
 * USED lines worth filing: one per lesson, minus lessons this run already
 * filed (the hook can see the same reply twice). Without a run id only the
 * repeats inside this reply are dropped.
 * @param {string} usedFile
 * @param {{ lesson: string, how: string }[]} used
 * @param {string | null} runId
 */
function usedNotYetFiled(usedFile, used, runId) {
  const keyOf = (lesson) => lesson.trim().toLowerCase();
  const seen = new Set();
  if (typeof runId === "string" && runId !== "" && existsSync(usedFile)) {
    for (const text of readFileSync(usedFile, "utf8").split("\n")) {
      try {
        const line = JSON.parse(text);
        if (line?.run === runId && typeof line.lesson === "string") seen.add(keyOf(line.lesson));
      } catch {}
    }
  }
  return used.filter((line) => {
    if (seen.has(keyOf(line.lesson))) return false;
    seen.add(keyOf(line.lesson));
    return true;
  });
}

/** A crew member's own shelf name: lowercase file names only, so a reply can't steer the write elsewhere. */
const isMember = (agent) => typeof agent === "string" && /^[a-z][a-z0-9-]*$/.test(agent);

/**
 * Files a reply's lines on the member's shelf: USED in used.jsonl (what earns
 * a candidate its rule), LESSON in jobs.jsonl (read at the next school run).
 * Only for a member whose shelf already exists. Returns how many lines it kept.
 * `runId` is the crew.json run, kept on each USED line so the job still proves
 * a goal step after crew.json trims that run from its history. `task` is the
 * run's task words, for the job type. `neededFix` here sees only notes that
 * came before; readers also check for a note that lands after.
 * @param {string | null} [runId]
 * @param {string | null} [task]
 */
export function saveAfterTask(schoolFolder, agent, project, reply, now = new Date(), runId = null, task = null) {
  if (!isMember(agent)) return 0;
  const shelf = join(schoolFolder, agent);
  if (!existsSync(shelf)) return 0;
  const { used, lessons } = afterTaskOf(reply);
  const at = now.toISOString();
  const place = typeof project === "string" && project !== "" ? project : null;
  const run = typeof runId === "string" && runId !== "" ? { run: runId } : {};
  const jobType = jobTypeOf(task);
  const neededFix = neededFixOf(at, place, fixNotesIn(shelf));
  const append = (file, records) => appendLinesLocked(join(shelf, file), records.map((record) => JSON.stringify(record)));
  const fresh = usedNotYetFiled(join(shelf, "used.jsonl"), used, runId);
  append("used.jsonl", fresh.map((line) => ({ at, lesson: line.lesson, rule: "", how: line.how, project: place, result: null, jobType, neededFix, ...run })));
  append("jobs.jsonl", lessons.map((lesson) => ({ at, project: place, jobType, lesson })));
  return fresh.length + lessons.length;
}
