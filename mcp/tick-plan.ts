import { closeSync, constants, fchmodSync, openSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { laterListOf } from "../lib/hub/plans-on-disk";
import { SET_ASIDE_STATUS } from "../lib/village/clipboard";

// The owner's tick from chat, carried over from build-board's `tick_plan` so a
// plan comes out exactly as build-board would leave it. The only change it
// makes is a step's box and status line, plus handing "current" on.

export type TickTo = "done" | "pending";

// Steps are '- [ ] **Step N: …**' boxes or '### N. Title' headings, as build-board finds them.
const STEP_HEAD = /^(?:- \[[ xX]\] \*\*Step ([^:*]+):|#{2,3} ([A-Za-z]{0,2}[0-9]+[a-z0-9]*(?:\.[0-9]+)?)\. )/gm;
// "not started" is taken whole: build-board took only "not" and left "current started" behind.
// The colon is required, so a note like "- Status code: 404" is never taken for one.
const STATUS_LINE = /^([ \t]*(?:[-*][ \t]+)?)\**Status(?:\*\*:|:(?:\*\*)?)[ \t]*\**((?:not[ -])?[A-Za-z][A-Za-z-]*)\**/m;
// A step's status line sits right under its head: before the first blank line or sub-heading.
const END_OF_STEP_HEAD = /\n[ \t]*(?:\n|#)/;
// "blocked" and "waiting" need the owner first, so the baton passes them like a parked step.
const NOT_NEXT = /^(?:blocked|waiting)\b/;
const BOX = /^- \[[ xX]\]/;
const TICKED_BOX = /^- \[[xX]\]/;

function statusLineOf(block: string): RegExpExecArray | null {
  const end = END_OF_STEP_HEAD.exec(block);
  return STATUS_LINE.exec(end === null ? block : block.slice(0, end.index));
}

function withStatus(block: string, word: string): string {
  const box = BOX.exec(block);
  if (box) block = `- [${word === "done" ? "x" : " "}]${block.slice(box[0].length)}`;
  const status = statusLineOf(block);
  if (status) {
    block = `${block.slice(0, status.index)}${status[1]}**Status:** ${word}${block.slice(status.index + status[0].length)}`;
  }
  return block;
}

function statusOf(block: string): string {
  const status = statusLineOf(block);
  if (status) return status[2].toLowerCase();
  return TICKED_BOX.test(block) ? "done" : "pending";
}

function canBeNext(block: string): boolean {
  const word = statusOf(block).replace(/-/g, " ");
  return word !== "done" && !SET_ASIDE_STATUS.test(word) && !NOT_NEXT.test(word);
}

/**
 * The plan with step `number` ticked done (and the next open step made
 * current) or put back (it is current again, later current steps go back to
 * not started). Null when the step isn't there, so nothing gets written.
 */
export function tickedPlan(text: string, number: string, to: TickTo): string | null {
  const later = laterListOf(text);
  const heads = [...text.matchAll(STEP_HEAD)].filter((head) => later === null || head.index < later.start || head.index >= later.end);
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
    for (let i = index + 1; i < out.length && next === -1; i += 1) if (canBeNext(out[i])) next = i;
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

/** Whether `folder` is `top` or somewhere under it, once every link in both is followed. */
function isWithin(folder: string, top: string): boolean {
  const real = realpathSync(folder);
  const realTop = realpathSync(top);
  return real === realTop || real.startsWith(realTop.endsWith(sep) ? realTop : `${realTop}${sep}`);
}

/**
 * Writes the ticked plan over the old one, keeping its permissions. It goes
 * to a new file beside it first and is then renamed into place, so a failed
 * write never leaves half a plan, and a link put there since the plan was
 * read is replaced, not followed. Throws, writing nothing, when the plan's
 * folder turns out to lead outside `plansFolder`.
 */
export function writePlan(planPath: string, text: string, plansFolder: string): void {
  if (!isWithin(dirname(planPath), plansFolder)) throw new Error("The plan isn't inside the plans folder.");
  const mode = statSync(planPath).mode & 0o7777;
  const spare = join(dirname(planPath), `.${basename(planPath)}.tick-${process.pid}`);
  const file = openSync(spare, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    try {
      // Set after opening, since the creation mode is cut down by the umask.
      fchmodSync(file, mode);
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
