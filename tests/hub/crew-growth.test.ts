import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { saveAfterTask } from "../../scripts/crew/after-task.mjs";
import { addProof, classroomOf, growthOf } from "../../scripts/crew/goals";
import { blindTextOf, compareThenVsNow, pairOf, pickOf, type CompareWorld } from "../../scripts/crew/then-vs-now";
import { whiteboardOf } from "../../scripts/hub/whiteboard";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function school(): string {
  const folder = mkdtempSync(join(tmpdir(), "crew-growth-"));
  roots.push(folder);
  return folder;
}

function put(path: string, text: string, changedMs?: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  if (changedMs !== undefined) utimesSync(path, changedMs / 1000, changedMs / 1000);
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-16T12:00:00Z");
const check = (at: string, checks: string, score: number, model = "haiku") => JSON.stringify({ at, model, checks, passed: score / 20, total: 5, score, tasks: [] });

describe("exam trend", () => {
  it("compares checkpoint to checkpoint and baseline to now, only on the same question set and model", () => {
    const root = school();
    // Window 1 opens 2026-11-29 and runs to 12-05.
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2026-11-01" }));
    put(join(root, "neo", "checks.jsonl"), [
      check("2026-11-20T12:00:00Z", "old-set", 100),
      check("2026-11-21T12:00:00Z", "new-set", 40),
      check("2026-11-22T12:00:00Z", "new-set", 80, "sonnet"),
      check("2026-12-02T12:00:00Z", "new-set", 60),
      check("2026-12-10T12:00:00Z", "new-set", 20),
    ].join("\n"));
    const growth = growthOf("neo", root);
    expect(growth.comparedOn).toEqual({ checks: "new-set", model: "haiku" });
    expect(growth.verdict).toBe("better");
    expect(growth.sinceBaseline).toBe("worse");
    expect(growth.series.map((each) => [each.checks, each.model, each.runs.map((run) => run.kind), each.verdict])).toEqual([
      ["old-set", "haiku", ["baseline"], "not enough yet"],
      ["new-set", "haiku", ["baseline", "checkpoint", "progress"], "better"],
      ["new-set", "sonnet", ["baseline"], "not enough yet"],
    ]);
    expect(growth.series[1].checkpoints?.map((run) => run.window)).toEqual(["window-1"]);
  });

  it("with no checkpoint yet, says not enough yet, and baseline to now still reads worse or same", () => {
    const root = school();
    put(join(root, "jig", "checks.jsonl"), [check("2026-12-01T08:00:00Z", "a", 80), check("2026-12-02T08:00:00Z", "a", 60)].join("\n"));
    expect(growthOf("jig", root)).toMatchObject({ verdict: "not enough yet", sinceBaseline: "worse" });
    put(join(root, "maya", "checks.jsonl"), [check("2026-12-01T08:00:00Z", "a", 60), check("2026-12-02T08:00:00Z", "a", 60)].join("\n"));
    expect(growthOf("maya", root).sinceBaseline).toBe("same");
  });
});

function crewWith(root: string, member: string): void {
  put(join(root, member, "creations", "first-try", "card.md"), `# ${member}'s first card\nMade 2026-12-01 and Dec 1, 2026.\nOLD PIECE`, NOW.getTime() - 10 * DAY);
  put(join(root, member, "creations", "middle", "card.md"), "MIDDLE PIECE", NOW.getTime() - 5 * DAY);
  put(join(root, member, "creations", "latest-work", "card.md"), `# ${member.toUpperCase()} latest\n12/15/2026\nNEW PIECE`, NOW.getTime() - DAY);
}

/** `said` is a fixed reply, or a reply worked out from the prompt (a judge that reads the pieces). */
function worldOf(root: string, coin: boolean, said: string | ((prompt: string) => string)): CompareWorld & { asked: string[][]; judgesRead: string[] } {
  const asked: string[][] = [];
  const judgesRead: string[] = [];
  return {
    asked,
    judgesRead,
    schoolFolder: root,
    now: NOW,
    agentFileOf: (member) => {
      judgesRead.push(member);
      return `---\nname: ${member}\n---\nYou are the ${member} persona.`;
    },
    roleOf: () => "Builder. Builds the step it's given.",
    ask: (args) => {
      asked.push(args);
      return { said: typeof said === "string" ? said : said(args.at(-1) as string), costUsd: 0.001, failure: null };
    },
    coin: () => coin,
  };
}

/** Always picks the slot holding NEW PIECE, so it agrees with itself when the slots swap. */
const picksNewPiece = (prompt: string) => (prompt.indexOf("NEW PIECE") < prompt.indexOf("OLD PIECE") ? "Winner: A\nWhy: Piece A is clearer than piece B." : "Winner: B\nWhy: Piece B is clearer than piece A.");

const promptOf = (args: string[]) => args.at(-1) as string;
const systemOf = (args: string[]) => args[args.indexOf("--system-prompt") + 1];

describe("then vs now", () => {
  it("pairs the newest with one at least a week older, else the oldest flagged too soon", () => {
    const piece = (ref: string, daysAgo: number) => ({ ref, madeMs: NOW.getTime() - daysAgo * DAY, text: ref });
    expect(pairOf([piece("a", 1)])).toBeNull();
    expect(pairOf([piece("a", 1), piece("b", 9), piece("c", 20)])).toMatchObject({ newer: { ref: "a" }, older: { ref: "b" }, tooSoon: false });
    expect(pairOf([piece("a", 1), piece("b", 3), piece("c", 2)])).toMatchObject({ newer: { ref: "a" }, older: { ref: "b" }, tooSoon: true });
  });

  it("strips names and dates", () => {
    expect(blindTextOf("Hexx's card for Big Bro, 2026-12-15T10:00:00Z, Dec 15, 2026, 15 December, 12/15/26, Type C", ["hexx", "Big Bro", "C"])).toBe("[name]'s card for [name], [date], [date], [date], [date], Type C");
  });

  it("shuffles blind and swaps: the judge never sees which is newer, and an agreeing pick maps back", () => {
    const root = school();
    crewWith(root, "hexx");
    for (const coin of [true, false]) {
      const world = worldOf(root, coin, picksNewPiece);
      const result = compareThenVsNow("hexx", world);
      expect(world.asked).toHaveLength(2);
      const [first, second] = world.asked.map(promptOf);
      for (const prompt of [first, second]) {
        for (const hint of ["hexx", "Hexx", "HEXX", "2026", "Dec 1", "12/15", "newer", "older", "first-try", "latest-work"]) expect(prompt).not.toContain(hint);
      }
      expect(first.indexOf("NEW PIECE") < first.indexOf("OLD PIECE")).toBe(coin);
      expect(second.indexOf("NEW PIECE") < second.indexOf("OLD PIECE")).toBe(!coin);
      expect(world.asked[0]).toContain("haiku");
      expect(result).toEqual({ record: { at: NOW.toISOString(), newer: "creations/latest-work", older: "creations/first-try", winner: "newer", why: "the newer piece is clearer than the older piece.", model: "haiku", judge: "mello", tooSoon: false, judgeNote: "judge not trusted yet" } });
    }
    expect(classroomOf("hexx", root, null).thenVsNow).toHaveLength(2);
  });

  it("stores unsure with both reasons when the swapped reads disagree", () => {
    const root = school();
    crewWith(root, "hexx");
    const result = compareThenVsNow("hexx", worldOf(root, true, "Winner: A\nWhy: Piece A is tighter."));
    expect(result).toMatchObject({ record: { winner: "unsure", why: "First read picked newer: the newer piece is tighter. Second read picked older: the older piece is tighter." } });
    const saved = JSON.parse(readFileSync(join(root, "hexx", "then-vs-now.jsonl"), "utf8"));
    expect(saved.winner).toBe("unsure");
    expect(classroomOf("hexx", root, null).thenVsNow[0].winner).toBe("unsure");
  });

  it("never lets a member judge itself: Mello's pieces go to Jig", () => {
    const root = school();
    crewWith(root, "mello");
    const world = worldOf(root, true, "**Winner:** tie\n**Why:** Both are fine.");
    const result = compareThenVsNow("mello", world);
    expect(world.judgesRead).toEqual(["jig"]);
    expect(systemOf(world.asked[0])).toContain("jig persona");
    expect(promptOf(world.asked[0])).not.toMatch(/mello/i);
    expect(result).toMatchObject({ record: { judge: "jig", winner: "tie", why: "Both are fine." } });
    const other = worldOf(school(), true, "");
    crewWith(other.schoolFolder, "hexx");
    compareThenVsNow("hexx", other);
    expect(other.judgesRead).toEqual(["mello"]);
  });

  it("saves nothing without 2 creations or a readable pick", () => {
    const root = school();
    put(join(root, "neo", "creations", "only", "a.md"), "one");
    expect(compareThenVsNow("neo", worldOf(root, true, "Winner: A"))).toEqual({ skipped: "fewer than 2 creations" });
    crewWith(root, "jig");
    expect(compareThenVsNow("jig", worldOf(root, true, "I like both."))).toEqual({ skipped: "the judge gave no Winner line" });
    expect(pickOf("Winner: B\nWhy: tighter.")).toEqual({ winner: "B", why: "tighter." });
    expect(pickOf("Winner: Piece A\nWhy: tighter.")).toEqual({ winner: "A", why: "tighter." });
  });
});

const goal = { id: "ship", goal: "ship tests", kind: "learning", steps: 3, done: 3, updated: "2026-12-14" };

describe("proof by run id", () => {
  it("keeps a job's proof after crew.json trims the run away", () => {
    const root = school();
    const folder = join(root, "neo");
    put(join(folder, "goals.json"), JSON.stringify([goal]));
    saveAfterTask(root, "neo", "agent-hub", "done\nUSED: spacing | spaced the review", NOW, "run-42");
    expect(JSON.parse(readFileSync(join(folder, "used.jsonl"), "utf8")).run).toBe("run-42");
    addProof(folder, { at: NOW.toISOString(), goal: "ship", kind: "job", ref: "run-42", note: "Used a lesson on a real job (run run-42)." });
    const crewFile = join(root, "crew.json");
    writeFileSync(crewFile, JSON.stringify({ open: {}, agents: { neo: { history: [] } } }));
    expect(classroomOf("neo", root, crewFile).goals[0]).toMatchObject({ done: 1, proof: [{ ref: "run-42" }] });
    addProof(folder, { at: NOW.toISOString(), goal: "ship", kind: "job", ref: "never-ran", note: "made up" });
    expect(classroomOf("neo", root, crewFile).goals[0].done).toBe(1);
  });
});

describe("whiteboard goals", () => {
  it("shows the live count from proof, not goals.json's saved done", () => {
    const root = school();
    const folder = join(root, "neo");
    put(join(folder, "goals.json"), JSON.stringify([goal]));
    const done = () => whiteboardOf(root, NOW.getTime(), undefined, null, null).crew.find((each) => each.agent === "neo")?.goals[0].done;
    expect(done()).toBe(0);
    put(join(folder, "creations", "deck", "a.md"), "made");
    addProof(folder, { at: NOW.toISOString(), goal: "ship", kind: "creation", ref: "creations/deck", note: "Made creations/deck at school." });
    expect(done()).toBe(1);
  });
});
