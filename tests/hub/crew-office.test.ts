import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { logShelfRead } from "../../scripts/crew/access-log";
import { classroomOf } from "../../scripts/crew/goals";
import { conferenceOf, conferenceParagraphOf, fileRecords, folderTextOf, saveTranscript, stageRecordOf, transcriptIn, voiceOf, knownPairsIn, latestReportCardIn, markOf, reportCardOf, retention, runJudgeCheck, saveFolder, spoken, stageOf, weakenedOf, windowOf, type OfficeWorld } from "../../scripts/crew/office";
import type { StageEvent, StageNow } from "../../scripts/crew/stages";
import { compareThenVsNow, judgeTrustedIn, type CompareWorld } from "../../scripts/crew/then-vs-now";
import { learningFileOf, phoneClassroomOf } from "../../scripts/hub/phone-learning";
import { runReportDay } from "../../scripts/crew/report-day";
import type { PushPayload } from "../../scripts/hub/push";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-16T12:00:00Z");

function school(): string {
  const folder = mkdtempSync(join(tmpdir(), "crew-office-"));
  roots.push(folder);
  return folder;
}

function put(path: string, text: string, changedMs?: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  if (changedMs !== undefined) utimesSync(path, changedMs / 1000, changedMs / 1000);
}

const lines = (items: readonly object[]) => `${items.map((item) => JSON.stringify(item)).join("\n")}\n`;

const REAL_PIECE = [
  "# Retry budget",
  "",
  "Cap retries at 3 per request so one bad host can't flood the queue. Each retry waits twice as long as the last.",
  "",
  "1. Read the `Retry-After` header first.",
  "2. Fall back to 200 ms, then 400 ms, then 800 ms.",
  "3. Give up after the third try and log the host.",
  "",
  "```ts",
  "const waitMs = 200 * 2 ** attempt;",
  "```",
  "",
  "This keeps 95% of transient errors from reaching the user while bounding the extra load to 3x.",
].join("\n");

function officeWorld(root: string): OfficeWorld {
  return { schoolFolder: root, crewFile: null, now: NOW, roleOf: () => "Builder" };
}

/** A member with three goals: one untouched, one with a creation proved this window, one fully done long ago. */
function student(root: string, member = "hexx"): string {
  const folder = join(root, member);
  put(join(folder, "goals.json"), JSON.stringify([
    { id: "ci-runs", goal: "Set up GitHub test runs (CI)", kind: "for Keani", steps: 4, done: 0, updated: "2026-12-01" },
    { id: "retry", goal: "Write a retry budget", kind: "learning", steps: 2, done: 0, updated: "2026-12-01" },
    { id: "chair", goal: "Blender chair", kind: "my own growth", steps: 1, done: 0, updated: "2026-12-01" },
  ]));
  put(join(folder, "creations", "retry-budget", "notes.md"), REAL_PIECE, NOW.getTime() - 2 * DAY);
  put(join(folder, "creations", "chair", "chair.md"), "A chair.", NOW.getTime() - 40 * DAY);
  put(join(folder, "checks.jsonl"), lines([{ at: "2026-11-01T08:00:00Z", model: "haiku", checks: "a", passed: 4, total: 5, score: 80, tasks: [] }]));
  put(join(folder, "goal-proof.jsonl"), lines([
    { at: "2026-12-15T09:00:00Z", goal: "retry", kind: "creation", ref: "creations/retry-budget", note: "Made creations/retry-budget." },
    { at: "2026-11-05T09:00:00Z", goal: "chair", kind: "creation", ref: "creations/chair", note: "Made creations/chair." },
  ]));
  return folder;
}

function judgeWorld(root: string, said: (prompt: string) => string): CompareWorld & { asked: string[][] } {
  const asked: string[][] = [];
  return {
    asked,
    schoolFolder: root,
    now: NOW,
    agentFileOf: (member) => `---\nname: ${member}\n---\nYou are ${member}.`,
    roleOf: () => "Builder. Builds the step it's given.",
    ask: (args) => {
      asked.push(args);
      return { said: said(args.at(-1) as string), costUsd: 0.001, failure: null };
    },
    coin: () => true,
  };
}

/** Picks whichever slot holds the real piece's code line, so it agrees with itself when the slots swap. */
const picksReal = (prompt: string) => {
  const a = prompt.slice(prompt.indexOf("## Piece A"), prompt.indexOf("## Piece B"));
  return a.includes("waitMs") ? "Winner: A\nWhy: Piece A has the steps." : "Winner: B\nWhy: Piece B has the steps.";
};

describe("judge check", () => {
  it("weakens a piece into a vaguer copy with the steps and code cut", () => {
    const weak = weakenedOf(`--- file 1 (md) ---\n${REAL_PIECE}`);
    expect(weak).toContain("# Retry budget");
    expect(weak).not.toContain("Retry-After");
    expect(weak).not.toContain("waitMs");
    expect(weak).not.toContain("800");
    expect(weak.length).toBeLessThan(REAL_PIECE.length);
  });

  it("scores the judge on known pairs, trusts it at 80% or more, and logs the judge's reads", () => {
    const root = school();
    student(root);
    put(join(root, "mello", "creations", "review", "review.md"), REAL_PIECE);
    expect(knownPairsIn(root).map((pair) => [pair.member, pair.ref])).toEqual([["hexx", "creations/retry-budget"], ["mello", "creations/review"]]);
    expect(judgeTrustedIn(root)).toBe(false);
    const world = judgeWorld(root, picksReal);
    const check = runJudgeCheck(world);
    expect(world.asked).toHaveLength(4);
    expect(check).toMatchObject({ correct: 2, total: 2, accuracy: 1, trusted: true, model: "haiku" });
    expect(check.pairs.map((pair) => pair.judge)).toEqual(["mello", "jig"]);
    expect(judgeTrustedIn(root)).toBe(true);
    const access = readFileSync(join(root, "access.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(access.map((line) => [line.member, line.reader, line.via])).toEqual([["hexx", "mello", "judge check"], ["mello", "jig", "judge check"]]);
  });

  it("marks then-vs-now 'judge not trusted yet' when the judge scores under 80%", () => {
    const root = school();
    student(root);
    const check = runJudgeCheck(judgeWorld(root, () => "Winner: A\nWhy: Piece A."));
    expect(check).toMatchObject({ correct: 0, total: 1, trusted: false, pairs: [{ result: "unsure" }] });
    const compared = compareThenVsNow("hexx", judgeWorld(root, picksReal));
    expect(compared).toMatchObject({ record: { judgeNote: "judge not trusted yet" } });
    const room = phoneClassroomOf(root, null).crew[0];
    expect(room).toMatchObject({ judgeTrusted: false, thenVsNow: [{ judgeNote: "judge not trusted yet" }] });
  });

  it("doesn't count skipped runs", () => {
    const root = school();
    student(root);
    const world = { ...judgeWorld(root, picksReal), ask: () => ({ said: "", costUsd: null, failure: "timeout" }) };
    expect(runJudgeCheck(world)).toMatchObject({ total: 0, accuracy: 0, trusted: false, pairs: [{ result: "skipped" }] });
  });
});

describe("report cards", () => {
  it("marks each goal on the four-step scale with a plain line for the role", () => {
    expect([markOf(0, 4), markOf(1, 4), markOf(2, 4), markOf(4, 4)]).toEqual(["beginning", "developing", "meeting", "exceeding"]);
    const root = school();
    student(root);
    const card = reportCardOf("hexx", officeWorld(root));
    expect(card.window).toMatchObject({ name: "Window 2", start: "2026-11-29T08:00:00.000Z" });
    expect(card.goals.map((goal) => [goal.id, goal.mark, goal.stepsThisWindow])).toEqual([["ci-runs", "beginning", 0], ["retry", "meeting", 1], ["chair", "exceeding", 0]]);
    expect(card.goals[1].looksLike).toBe('As Builder, on track with "Write a retry budget": 1 of 2 steps backed by real work, half or more.');
  });

  it("uses the school calendar once it has started: period n closes with check window n", () => {
    const root = school();
    const folder = student(root);
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2026-12-01", everyDays: 28, openDays: 7, finalizeDaysAfter: 2, windows: [] }));
    const midnight = (day: string) => new Date(`${day}T00:00:00`).toISOString();
    expect(windowOf(folder, root, NOW)).toEqual({ name: "Window 1", start: midnight("2026-12-01"), end: midnight("2026-12-29") });
    expect(windowOf(folder, root, new Date("2027-01-05T12:00:00Z"))).toMatchObject({ name: "Window 2", start: midnight("2026-12-29") });
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2027-02-01", everyDays: 28, openDays: 7, finalizeDaysAfter: 2, windows: [] }));
    expect(windowOf(folder, root, NOW)).toMatchObject({ name: "Window 2", start: "2026-11-29T08:00:00.000Z" });
  });

  it("keeps one card per window: a rerun replaces it", () => {
    const root = school();
    student(root);
    fileRecords(officeWorld(root));
    fileRecords(officeWorld(root));
    fileRecords({ ...officeWorld(root), now: new Date(NOW.getTime() + 30 * DAY) });
    const cards = readFileSync(join(root, "hexx", "report-cards.jsonl"), "utf8").trim().split("\n");
    expect(cards.map((line) => JSON.parse(line).window.name)).toEqual(["Window 2", "Window 3"]);
    expect(latestReportCardIn(join(root, "hexx"))?.window.name).toBe("Window 3");
  });
});

describe("cumulative folder and handoffs", () => {
  it("writes a one-page folder tagging the best evidence per goal", () => {
    const root = school();
    student(root);
    fileRecords(officeWorld(root));
    const text = readFileSync(join(root, "hexx", "folder.md"), "utf8");
    expect(text).toContain("Role: Builder. Level 0");
    expect(text).toContain("Stage: Pre-K (Early), since 2026-11-01.");
    expect(text).toContain("### Pre-K (Early): 2026-11-01 to now\nGoals met: Blender chair.\nBest work:\n- Write a retry budget: creations/retry-budget (creation, 2026-12-15)");
    expect(text).toContain("Report card: Window 2: 1 beginning, 1 meeting, 1 exceeding.");
    expect(text).not.toContain("What they can be trusted with");
    expect(text).toMatch(/## Stuck spots\n- Set up GitHub test runs \(CI\): no new proof since the last checkpoint/);
    expect(existsSync(join(root, "hexx", "handoffs"))).toBe(false);
  });

  it("freezes a handoff copy on a level-up or a role change, not otherwise", () => {
    const root = school();
    const folder = join(root, "hexx");
    const page = (level: number, role: string) => `<!-- level: ${level}; role: ${role} -->\n# Hexx\nLevel ${level}\n`;
    expect(saveFolder(folder, page(1, "Builder"), "2026-12-16")).toBeNull();
    expect(saveFolder(folder, page(1, "Builder"), "2026-12-16")).toBeNull();
    expect(saveFolder(folder, page(2, "Builder"), "2026-12-16")).toBe(join("handoffs", "2026-12-16-level-2.md"));
    expect(saveFolder(folder, page(2, "Tester"), "2026-12-16")).toBe(join("handoffs", "2026-12-16-new-role.md"));
    expect(readFileSync(join(folder, "handoffs", "2026-12-16-level-2.md"), "utf8")).toBe(page(2, "Builder"));
    expect(readFileSync(join(folder, "folder.md"), "utf8")).toBe(page(2, "Tester"));
  });

  it("adds the latest card and folder summary to the classroom, both optional", () => {
    const root = school();
    student(root);
    expect(phoneClassroomOf(root, null).crew[0]).not.toHaveProperty("reportCard");
    fileRecords(officeWorld(root));
    const room = phoneClassroomOf(root, null).crew[0];
    expect(room.reportCard).toMatchObject({ member: "hexx", window: { name: "Window 2" } });
    expect(room.folder?.startsWith("# Hexx: lifelong folder")).toBe(true);
  });
});

describe("stages, Pre-K to career", () => {
  const roomAt = (root: string, stage: StageNow, stageHistory: StageEvent[] = []) => ({ ...classroomOf("hexx", root, null), stage, stageHistory });
  const promoted = (from: string, to: string, at: string): StageEvent => ({ at, member: "hexx", kind: "promoted", from, to, reason: "goals met", by: "hub" });

  it("words the card for the band: school marks, a course grade, a work review", () => {
    expect(["Early", "Elementary", "Middle", "High", "College", "Career"].map(voiceOf)).toEqual(["school marks", "school marks", "course grade", "course grade", "course grade", "work review"]);
    const root = school();
    student(root);
    const course = reportCardOf("hexx", officeWorld(root), roomAt(root, { name: "Grade 10", band: "High", since: "2026-12-01T00:00:00Z" }));
    expect(course.goals[1]).toMatchObject({ mark: "meeting", label: "meeting", looksLike: 'As Builder, passing "Write a retry budget": 1 of 2 steps graded as real work, half the course or more.' });
    const work = reportCardOf("hexx", officeWorld(root), roomAt(root, { name: "Professional", band: "Career", since: "2026-12-01T00:00:00Z" }));
    expect(work.goals.map((goal) => goal.label)).toEqual(["learning", "owns it", "teaches it"]);
    expect(work.stage).toEqual({ name: "Professional", band: "Career" });
  });

  it("keeps every stage on the transcript for life and adds what a career member can be trusted with", () => {
    const root = school();
    const folder = student(root);
    const world = officeWorld(root);
    const preK = roomAt(root, { name: "Pre-K", band: "Early", since: "2026-11-01T00:00:00Z" });
    saveTranscript(folder, stageRecordOf(reportCardOf("hexx", world, preK), preK, preK.stage, NOW), []);
    const events = [
      { at: "2026-11-01T00:00:00Z", member: "hexx", kind: "start", from: null, to: "Pre-K", reason: "started", by: "hub" } as StageEvent,
      promoted("Pre-K", "Kindergarten", "2026-12-01T00:00:00Z"),
      promoted("Kindergarten", "Apprentice", "2026-12-10T00:00:00Z"),
    ];
    const career = roomAt(root, { name: "Apprentice", band: "Career", since: "2026-12-10T00:00:00Z" }, events);
    const { history } = stageOf(career, folder, NOW);
    const card = reportCardOf("hexx", world, career);
    saveTranscript(folder, stageRecordOf(card, career, career.stage, NOW), history);
    expect(transcriptIn(folder).map((record) => [record.stage, record.from.slice(0, 10), record.to?.slice(0, 10) ?? null])).toEqual([
      ["Pre-K", "2026-11-01", "2026-12-01"],
      ["Kindergarten", "2026-12-01", "2026-12-10"],
      ["Apprentice", "2026-12-10", null],
    ]);
    saveTranscript(folder, stageRecordOf(card, career, career.stage, NOW), history);
    expect(transcriptIn(folder)).toHaveLength(3);
    const text = folderTextOf("hexx", world, card, career);
    expect(text).toContain("## What they can be trusted with\n- Write a retry budget (owns it)\n- Blender chair (teaches it)");
    expect(text.indexOf("### Apprentice (Career)")).toBeLessThan(text.indexOf("### Kindergarten: 2026-12-01 to 2026-12-10"));
    expect(text).toContain("### Pre-K (Early): 2026-11-01 to 2026-12-01");
    expect(conferenceParagraphOf("hexx", card, career, history)).toMatch(/^Hexx moved up to Apprentice in their career\. As our Builder/);
  });

  it("freezes a handoff at a stage promotion", () => {
    const root = school();
    const folder = join(root, "hexx");
    const page = (stage: string) => `<!-- level: 1; role: Builder; stage: ${stage} -->\n# Hexx\n`;
    expect(saveFolder(folder, "<!-- level: 1; role: Builder -->\n# Hexx\n", "2026-12-16")).toBeNull();
    expect(saveFolder(folder, page("Pre-K"), "2026-12-16")).toBeNull();
    expect(saveFolder(folder, page("Kindergarten"), "2026-12-16")).toBe(join("handoffs", "2026-12-16-kindergarten.md"));
    expect(saveFolder(folder, page("Grade 1"), "2026-12-17")).toBe(join("handoffs", "2026-12-17-grade-1.md"));
  });

  it("keeps transcript best work out of retention", () => {
    const root = school();
    const folder = student(root);
    put(join(folder, "creations", "kept-by-transcript", "a.md"), "x", NOW.getTime() - 200 * DAY);
    put(join(folder, "transcript.jsonl"), lines([{ stage: "Pre-K", band: "", from: "2026-01-01", to: "2026-06-01", goalsMet: [], bestWork: [{ goal: "g", ref: "creations/kept-by-transcript", kind: "creation", at: "2026-05-01" }], card: "x", updated: "2026-06-01" }]));
    expect(retention(root, NOW, true)).toEqual([]);
  });
});

describe("parent conference", () => {
  it("reads out loud: no symbols, paths or ids", () => {
    const root = school();
    student(root);
    const said = conferenceOf(officeWorld(root));
    expect(said).toBe("Hexx is in Pre-K. As our Builder, they're at level 0. Got better at Write a retry budget with 1 new step. Stuck on Set up GitHub test runs CI, with no real work on it yet. Next goal: Write a retry budget, 1 of 2 steps done.");
    expect(said).not.toMatch(/[/_{}()[\]<>#*`|\\]|creations|ci-runs/);
    expect(spoken("Fix (CI) for creations/x_y -> done")).toBe("Fix CI for creations x y done");
  });
});

describe("retention", () => {
  function messy(root: string): string {
    const folder = student(root);
    put(join(folder, "jobs.jsonl"), lines([{ at: "2026-08-01T00:00:00Z", lesson: "old" }, { at: "2026-12-10T00:00:00Z", lesson: "new" }]));
    put(join(folder, "creations", "old-sketch", "sketch.md"), "old", NOW.getTime() - 120 * DAY);
    utimesSync(join(folder, "creations", "chair", "chair.md"), (NOW.getTime() - 120 * DAY) / 1000, (NOW.getTime() - 120 * DAY) / 1000);
    return folder;
  }

  it("dry run plans moves and touches nothing", () => {
    const root = school();
    const folder = messy(root);
    const moves = retention(root, NOW, true);
    expect(moves.map((move) => [move.kind, move.from, move.lines])).toEqual([["jobs", "jobs.jsonl", 1], ["creation", "creations/old-sketch", undefined]]);
    expect(existsSync(join(folder, "archive"))).toBe(false);
    expect(readFileSync(join(folder, "jobs.jsonl"), "utf8")).toContain("old");
  });

  it("moves old working files into archive, keeps proof-backed creations, deletes nothing", () => {
    const root = school();
    const folder = messy(root);
    retention(root, NOW, false);
    expect(readFileSync(join(folder, "jobs.jsonl"), "utf8")).toBe(`${JSON.stringify({ at: "2026-12-10T00:00:00Z", lesson: "new" })}\n`);
    expect(readFileSync(join(folder, "archive", "jobs.jsonl"), "utf8")).toContain('"lesson":"old"');
    expect(readFileSync(join(folder, "archive", "creations", "old-sketch", "sketch.md"), "utf8")).toBe("old");
    expect(existsSync(join(folder, "creations", "old-sketch"))).toBe(false);
    expect(existsSync(join(folder, "creations", "chair", "chair.md"))).toBe(true);
    expect(retention(root, NOW, false)).toEqual([]);
  });
});

describe("access log", () => {
  it("logs reads by others, never the member itself or the hub", () => {
    const root = school();
    expect(logShelfRead(root, { member: "hexx", reader: "hexx", what: ["rules.md"], via: "test" })).toBe(false);
    expect(logShelfRead(root, { member: "hexx", reader: "hub", what: ["rules.md"], via: "test" })).toBe(false);
    expect(existsSync(join(root, "access.jsonl"))).toBe(false);
    expect(logShelfRead(root, { member: "hexx", reader: "mello", what: ["creations/a"], via: "test", at: NOW })).toBe(true);
    expect(JSON.parse(readFileSync(join(root, "access.jsonl"), "utf8"))).toEqual({ at: NOW.toISOString(), member: "hexx", reader: "mello", what: ["creations/a"], via: "test" });
  });

  it("logs the owner opening a shelf file on the phone", () => {
    const root = school();
    put(join(root, "hexx", "learned.md"), "## 2026-12-14 Joints\n");
    expect(learningFileOf(root, "hexx", ["learned.md"])).not.toBeNull();
    expect(learningFileOf(root, "hexx", ["nope.md"])).toBeNull();
    const access = readFileSync(join(root, "access.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(access).toMatchObject([{ member: "hexx", reader: "owner", what: ["learned.md"], via: "phone" }]);
  });
});

describe("report day", () => {
  it("compares per window, files the cards, saves the conference for the classroom and pushes one short line", async () => {
    const root = school();
    student(root);
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2026-11-01" }));
    const pushed: PushPayload[] = [];
    const lines = await runReportDay({ office: officeWorld(root), compare: judgeWorld(root, picksReal), push: async (payload) => void pushed.push(payload) });
    expect(lines[0]).toContain("window-1");
    expect(lines.some((line) => line.startsWith("Judge check:"))).toBe(true);
    expect(pushed).toEqual([{ title: "Report cards are in", body: "Tap to open the classroom.", house: "classroom" }]);
    const row = readFileSync(join(root, "hexx", "then-vs-now.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(row.at(-1)).toMatchObject({ window: "window-1" });
    expect(latestReportCardIn(join(root, "hexx"))?.checkpoints).toEqual([{ window: "window-1", status: "makeup due" }]);
    const classroom = phoneClassroomOf(root, null);
    expect(classroom.conference).toMatchObject({ window: "window-1", at: NOW.toISOString() });
    expect(classroom.conference?.text).toContain("Hexx");
  });

  it("says a makeup came in late on the card and in the conference", () => {
    const root = school();
    const folder = student(root);
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2026-11-01" }));
    put(join(folder, "checks.jsonl"), lines([
      { at: "2026-11-01T08:00:00Z", model: "haiku", checks: "a", passed: 4, total: 5, score: 80, tasks: [], kind: "baseline" },
      { at: "2026-12-09T08:00:00Z", model: "haiku", checks: "a", passed: 5, total: 5, score: 100, tasks: [], kind: "checkpoint", window: "window-1", late: true },
    ]));
    fileRecords(officeWorld(root));
    expect(latestReportCardIn(folder)?.checkpoints).toEqual([{ window: "window-1", status: "made up late" }]);
    expect(conferenceOf(officeWorld(root))).toContain("Made up the window 1 role check late.");
  });

  it("does nothing before a window has closed", async () => {
    const root = school();
    student(root);
    const pushed: PushPayload[] = [];
    expect(await runReportDay({ office: officeWorld(root), compare: judgeWorld(root, picksReal), push: async (payload) => void pushed.push(payload) })).toEqual(["No check window has closed yet: no report day."]);
    expect(pushed).toEqual([]);
  });
});

describe("the phone classroom", () => {
  it("carries each member's stage, help tier and next checkpoint", () => {
    const root = school();
    student(root);
    student(root, "sora");
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2099-01-01" }));
    put(join(root, "stage-history.jsonl"), lines([{ at: "2026-12-16T08:00:00Z", member: "hexx", kind: "start", from: null, to: "Pre-K", reason: "Started.", by: "hub" }]));
    const record = (tier: number) => ({ tier, since: "2026-12-16T08:00:00Z", reason: "", because: [], override: null, history: [] });
    put(join(root, "tiers.json"), JSON.stringify({ hexx: record(2), sora: { ...record(2), override: { tier: 1, at: "2026-12-16T09:00:00Z", why: "Keani said so." } } }));
    const [hexx, sora] = phoneClassroomOf(root, null).crew;
    expect(hexx).toMatchObject({ stage: { name: "Pre-K", band: "Early" }, tier: 2, checkpoint: { start: "2099-01-29", open: false } });
    expect(sora).toMatchObject({ tier: 1, checkpoint: { start: "2099-01-29" } });
    expect(sora).not.toHaveProperty("stage");
  });

  it("leaves them out before the office has records", () => {
    const root = school();
    student(root);
    const [hexx] = phoneClassroomOf(root, null).crew;
    for (const key of ["stage", "tier", "checkpoint"]) expect(hexx).not.toHaveProperty(key);
  });
});
