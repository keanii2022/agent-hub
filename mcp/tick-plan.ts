import { closeSync, constants, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

// The owner's tick from chat, carried over from build-board's `tick_plan` so a
// plan comes out exactly as build-board would leave it. The only change it
// makes is a step's box and status line, plus handing "current" on.

export type TickTo = "done" | "pending";

// Steps are '- [ ] **Step N: …**' boxes or '### N. Title' headings, as build-board finds them.
const STEP_HEAD = /^(?:- \[[ xX]\] \*\*Step ([^:*]+):|#{2,3} ([A-Za-z]{0,2}[0-9]+[a-z0-9]*(?:\.[0-9]+)?)\. )/gm;
// "not started" is taken whole: build-board took only "not" and left "current started" behind.
const STATUS_LINE = /^([ \t]*(?:[-*][ \t]+)?)\**Status\**:?\**:?[ \t]*\**((?:not[ -])?[A-Za-z][A-Za-z-]*)\**/m;
const LATER = /^## (?:Later|Parked)\b/m;
const BOX = /^- \[[ xX]\]/;
const TICKED_BOX = /^- \[[xX]\]/;

function withStatus(block: string, word: string): string {
  const box = BOX.exec(block);
  if (box) block = `- [${word === "done" ? "x" : " "}]${block.slice(box[0].length)}`;
  const status = STATUS_LINE.exec(block);
  if (status) {
    block = `${block.slice(0, status.index)}${status[1]}**Status:** ${word}${block.slice(status.index + status[0].length)}`;
  }
  return block;
}

function statusOf(block: string): string {
  const status = STATUS_LINE.exec(block);
  if (status) return status[2].toLowerCase();
  return TICKED_BOX.test(block) ? "done" : "pending";
}

/**
 * The plan with step `number` ticked done (and the next open step made
 * current) or put back (it is current again, later current steps go back to
 * not started). Null when the step isn't there, so nothing gets written.
 */
export function tickedPlan(text: string, number: string, to: TickTo): string | null {
  const later = LATER.exec(text);
  const heads = [...text.matchAll(STEP_HEAD)].filter((head) => later === null || head.index < later.index);
  const blocks = heads.map((head, i) => ({
    number: (head[1] ?? head[2]).trim(),
    text: text.slice(head.index, i + 1 < heads.length ? heads[i + 1].index : text.length),
  }));
  const index = blocks.findIndex((block) => block.number === number);
  if (index === -1) return null;

  const out = blocks.map((block) => block.text);
  out[index] = withStatus(out[index], to === "done" ? "done" : "current");
  if (to === "done") {
    // Hand the baton to the next open step, and only one step is current.
    let next = -1;
    for (let i = index + 1; i < out.length && next === -1; i += 1) if (statusOf(out[i]) !== "done") next = i;
    for (let i = 0; i < out.length; i += 1) {
      if (i === index) continue;
      const word = statusOf(out[i]);
      if (i === next && word !== "current") out[i] = withStatus(out[i], "current");
      else if (i !== next && word === "current" && !TICKED_BOX.test(out[i])) out[i] = withStatus(out[i], "not-started");
    }
  } else {
    for (let i = index + 1; i < out.length; i += 1) {
      if (statusOf(out[i]) === "current") out[i] = withStatus(out[i], "not-started");
    }
  }
  const first = heads[0].index;
  const last = blocks[blocks.length - 1];
  return text.slice(0, first) + out.join("") + text.slice(heads[heads.length - 1].index + last.text.length);
}

/**
 * Writes the ticked plan over the old one. It goes to a new file beside it
 * first and is then renamed into place, so a failed write never leaves half a
 * plan, and a link put there since the plan was read is replaced, not followed.
 */
export function writePlan(planPath: string, text: string): void {
  const spare = join(dirname(planPath), `.${basename(planPath)}.tick-${process.pid}`);
  const file = openSync(spare, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644);
  try {
    try {
      writeFileSync(file, text);
    } finally {
      closeSync(file);
    }
    renameSync(spare, planPath);
  } catch (problem) {
    rmSync(spare, { force: true });
    throw problem;
  }
}
