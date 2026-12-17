// Break team A: then-vs-now and the blind judge. Each `it.fails` is a real bug
// that flips to a failure (and should become a plain `it`) once it's fixed.
// See docs/break-log/team-a.md for the plain-words write-up.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runJudgeCheck, strengthsOf, weakenedOf, type ReportCard } from "../../../scripts/crew/office";
import type { Classroom } from "../../../scripts/crew/goals";
import {
  JUDGE_CHECK_FILE,
  JUDGE_NOT_TRUSTED,
  compareThenVsNow,
  creationsIn,
  judgeTrustedIn,
  pairOf,
  pickOf,
  type CompareWorld,
} from "../../../scripts/crew/then-vs-now";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const NOW = new Date("2026-12-16T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function school(): string {
  const folder = mkdtempSync(join(tmpdir(), "break-a-judge-"));
  folders.push(folder);
  return folder;
}

/** A real-looking piece, long enough for the known-answer check (400+ letters). */
const LONG_PIECE = [
  "# How I test a form",
  "",
  "Start with the empty case. A form that takes nothing should say what it needs in plain words.",
  "",
  "1. Leave every field blank and press send.",
  "2. Paste 10,000 letters into the name box.",
  "3. Try a date of 31 February.",
  "",
  "Then the weird order: fill the last field first, go back, change the first one, and send twice fast. Most forms break on the double send because the button stays live for 300ms.",
  "",
  "```ts",
  "expect(send()).toBe(false);",
  "```",
].join("\n");

function piece(schoolFolder: string, member: string, slug: string, text: string, madeMs: number): void {
  const folder = join(schoolFolder, member, "creations", slug);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "notes.md");
  writeFileSync(file, text);
  utimesSync(file, madeMs / 1000, madeMs / 1000);
}

/** A judge that always spots the weakened copy: it picks whichever slot doesn't carry the cut-down text. */
function sharpJudge(args: readonly string[]): { said: string; costUsd: null; failure: null } {
  const prompt = args.join("\n");
  const pieceA = prompt.slice(prompt.indexOf("## Piece A"), prompt.indexOf("## Piece B"));
  const weakInA = pieceA.includes("Do the usual steps") || pieceA.includes("(some code would go here)");
  return { said: `Winner: ${weakInA ? "B" : "A"}\nWhy: Piece ${weakInA ? "B" : "A"} is more specific.`, costUsd: null, failure: null };
}

function world(schoolFolder: string, overrides: Partial<CompareWorld> = {}): CompareWorld {
  return {
    schoolFolder,
    now: NOW,
    agentFileOf: (name) => (name === "mello" || name === "jig" ? `---\nname: ${name}\n---\nAn invented judge.` : null),
    roleOf: () => "Tester. Tries to break things.",
    ask: sharpJudge,
    coin: () => true,
    ...overrides,
  };
}

describe("A9 judge replies that read wrong", () => {
  it.fails("'Winner: a tie' is a tie, not a win for Piece A", () => {
    expect(pickOf("Winner: a tie\nWhy: They are equally useful.")?.winner).toBe("tie");
  });

  it.fails("a judge that echoes the template line first is read by its real pick", () => {
    expect(pickOf("Winner: A, B or tie\n\nWinner: B\nWhy: Piece B names the steps.")?.winner).toBe("B");
  });

  it("odd replies that can't be read are skipped, not guessed", () => {
    for (const said of ["", "Winner: both", "Winner: neither", "I'd rather not pick a winner here.", "Piece A"]) {
      expect(pickOf(said)).toBeNull();
    }
    expect(pickOf("**Winner:** Piece B\n**Why:** Piece B is clearer.")).toEqual({ winner: "B", why: "Piece B is clearer." });
  });
});

describe("A10 the judge check trusts a tiny sample", () => {
  it.fails("one right answer, with every other pair skipped, doesn't make the judge trusted", () => {
    const folder = school();
    for (const member of ["hexx", "maya", "sora", "neo", "mars"]) piece(folder, member, "form-test", LONG_PIECE, NOW.getTime());
    // Only the first judging gets a real answer; the model is down for the rest.
    let calls = 0;
    const flaky: CompareWorld["ask"] = (args) => (++calls <= 2 ? sharpJudge(args) : { said: "", costUsd: null, failure: "claude exited 1" });
    const check = runJudgeCheck(world(folder, { ask: flaky }));
    expect(check.total).toBe(1);
    expect(check.trusted).toBe(false);
  });
});

describe("A11 an outage wipes out the judge's trust", () => {
  it.fails("a judge check where every model call failed keeps the last real score", () => {
    const folder = school();
    piece(folder, "hexx", "form-test", LONG_PIECE, NOW.getTime());
    writeFileSync(join(folder, JUDGE_CHECK_FILE), `${JSON.stringify({ at: "2026-12-10T00:00:00Z", model: "m", correct: 9, total: 10, accuracy: 0.9, trusted: true, pairs: [] })}\n`);
    expect(judgeTrustedIn(folder)).toBe(true);
    runJudgeCheck(world(folder, { ask: () => ({ said: "", costUsd: null, failure: "network down" }) }));
    expect(judgeTrustedIn(folder)).toBe(true);
  });
});

function card(judgeTrusted: boolean): ReportCard {
  return { goals: [], judgeTrusted } as unknown as ReportCard;
}
function room(thenVsNow: Classroom["thenVsNow"]): Classroom {
  return { goals: [], exams: { verdict: "not enough yet", comparedOn: null, series: [] }, thenVsNow } as Classroom;
}
const JUDGING = { at: "2026-12-01T00:00:00Z", newer: "creations/b", older: "creations/a", winner: "newer" as const, why: "x", model: "m", judge: "mello", tooSoon: false };

describe("A12 report-card strengths from judgings that don't count", () => {
  it.fails("a pick made while the judge wasn't trusted isn't a strength later, once the judge passes", () => {
    const untrusted = { ...JUDGING, judgeNote: JUDGE_NOT_TRUSTED };
    expect(strengthsOf(card(true), room([untrusted]))).not.toContain("Newest work beat older work in a blind judging");
  });

  it.fails("a too-soon judging (pieces under a week apart) isn't a strength", () => {
    expect(strengthsOf(card(true), room([{ ...JUDGING, tooSoon: true }]))).not.toContain("Newest work beat older work in a blind judging");
  });
});

describe("A13 the weakened copy gives itself away", () => {
  it.fails("the known-answer copy carries no stock phrase the judge could spot instead of judging", () => {
    const weak = weakenedOf(`--- file 1 (md) ---\n${LONG_PIECE}`);
    for (const giveaway of ["Do the usual steps.", "(some code would go here)", "(the rest is left out)"]) expect(weak).not.toContain(giveaway);
  });
});

describe("A14 newer and older come from file times", () => {
  it.fails("touching an old piece (a typo fix, a copy, a checkout) doesn't make it the 'newer' one", () => {
    const folder = school();
    piece(folder, "hexx", "a-first-try", "First try.", NOW.getTime() - 30 * DAY_MS);
    piece(folder, "hexx", "b-latest", "Latest.", NOW.getTime() - 1 * DAY_MS);
    // A one-letter fix in the old piece today.
    piece(folder, "hexx", "a-first-try", "First try!", NOW.getTime());
    expect(pairOf(creationsIn(join(folder, "hexx")))?.newer.ref).toBe("creations/b-latest");
  });
});

describe("A15 crew:compare on a name with no shelf", () => {
  it.fails("a typo'd member name says there's no such shelf, not 'fewer than 2 creations'", () => {
    const folder = school();
    mkdirSync(join(folder, "mello"));
    const result = compareThenVsNow("melo", world(folder));
    expect(result).toEqual({ skipped: expect.stringMatching(/no shelf|no crew member|not found/i) });
  });
});
