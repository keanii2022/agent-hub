import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CREW_MISSION } from "../../config/crew-mission";
import { libraryOf, libraryTrimOf, trimLibrary } from "../../lib/crew/library";
import { libraryPathOf } from "../../lib/money/shelf";
import { UNATTENDED_WORDS, permissionTool } from "../../mcp/permission-tool";
import type { HubTools } from "../../mcp/tools";
import { HELPS_LINE, LESSONS_END, LESSONS_START, RULES_AT_MOST, candidatesIn, candidatesWith, jobFileWithLessons, newRuleOf, promoteEarned, rulesEarned, rulesIn, rulesMovedToCandidates, saveCandidates, saveRules, schoolArgsOf, schoolPromptOf, schoolResultOf, schoolWordsOf, shelfSnapshotOf, tryingLinesOf, usedLinesIn, usesMatched, usesOf } from "../../scripts/crew/school";
import { goalPickOf, goalsIn } from "../../scripts/crew/goals";
import { EMPTY_CLOCK_STATE, SCHOOL_SCRIPT, nextJob, tickClock, type ClockJob, type ClockState, type ClockWorld } from "../../scripts/hub/crew-clock";
import { CHAT_APPROVALS_VARIABLE, chatApprovalsPlaceFrom, type ChatApprovalsPlace } from "../../scripts/hub/chat-approvals";
import { PERMISSION_PROMPT_TOOL, houseContextOf } from "../../scripts/hub/talk-to-house";
import { addCrewNote } from "../../scripts/hub/crew-notebook";

const folders: string[] = [];
function freshFolder(prefix = "crew-school-"): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  folders.push(folder);
  return folder;
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function put(root: string, path: string, text: string, daysAgo = 0): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  const at = new Date(Date.now() - daysAgo * 86_400_000);
  utimesSync(full, at, at);
}

const SORA = { name: "sora", role: "Designer", job: "Sora, the designer." };

describe("a school run can always save its notes", () => {
  /** The place the school run's permission tool gets, read back the way mcp/server.ts reads it. */
  function placeOf(args: string[]): ChatApprovalsPlace {
    const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]) as { mcpServers: Record<string, { env: Record<string, string> }> };
    const place = chatApprovalsPlaceFrom(Object.values(config.mcpServers)[0].env[CHAT_APPROVALS_VARIABLE]);
    if (place === null) throw new Error("no place");
    return place;
  }

  function hubFor(place: ChatApprovalsPlace): HubTools {
    return {
      openStore: () => {
        throw new Error("not used");
      },
      now: () => new Date(),
      realFeeds: () => [],
      plans: () => ({ plansFolder: null, hubFolder: "." }),
      chatApprovals: () => ({ place, timeoutMs: 1_000, checkEveryMs: 10, makeId: () => "id", now: () => new Date() }),
    };
  }

  async function decisionOf(place: ChatApprovalsPlace, tool: string, input: Record<string, unknown>) {
    const answer = await permissionTool.call(hubFor(place), { tool_name: tool, input, tool_use_id: "t" });
    return JSON.parse(answer.text) as { behavior: string; message?: string };
  }

  it("answers Claude Code's dot-folder ask: writes inside the member's shelf pass with no prompt, from the clock too", async () => {
    // Under a folder whose name ends in a dot (like the home folder), Claude Code asks
    // even after the folder gate's hook allows; before step 113 nobody answered that ask.
    const home = join(freshFolder(), "someone.");
    const shelf = join(home, "hub", "data", "crew-school", "sora");
    mkdirSync(shelf, { recursive: true });
    const chats = freshFolder();
    const args = schoolArgsOf(SORA, "learn", shelf, chats, "run-1");
    expect(args[args.indexOf("--permission-prompt-tool") + 1]).toBe(PERMISSION_PROMPT_TOOL);
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("manual");
    const place = placeOf(args);
    expect(place).toMatchObject({ unattended: true, agent: "sora", folders: { write: [shelf], read: [] } });

    expect(await decisionOf(place, "Write", { file_path: join(shelf, "learned.md"), content: "x" })).toMatchObject({ behavior: "allow" });
    expect(await decisionOf(place, "Write", { file_path: join(shelf, "creations", "color", "wheel.svg"), content: "x" })).toMatchObject({ behavior: "allow" });
    expect(await decisionOf(place, "Edit", { file_path: join(shelf, "summaries", "color.md") })).toMatchObject({ behavior: "allow" });
  });

  it("anything outside the shelf is refused right away, never waited on", async () => {
    const shelf = join(freshFolder(), "crew-school", "sora");
    mkdirSync(shelf, { recursive: true });
    const place = placeOf(schoolArgsOf(SORA, "learn", shelf, freshFolder()));
    expect(await decisionOf(place, "Write", { file_path: join(shelf, "..", "maya", "learned.md"), content: "x" })).toEqual({ behavior: "deny", message: UNATTENDED_WORDS });
    expect(await decisionOf(place, "Bash", { command: "rm -rf /" })).toEqual({ behavior: "deny", message: UNATTENDED_WORDS });
  });
});

describe("the school prompt", () => {
  it("reads what other members put in the crew notebook that fits its role, not its own notes", () => {
    const data = freshFolder();
    const shelf = join(data, "crew-school", "sora");
    mkdirSync(shelf, { recursive: true });
    addCrewNote(data, { by: "carmina", at: "2026-12-16T12:00:00.000Z", topic: "keyboard accessibility", from: "school", text: "On any new screen, do a keys-only pass before calling it done." });
    addCrewNote(data, { by: "benjamin", at: "2026-12-16T12:00:00.000Z", topic: "bills", from: "school", text: "Flag a subscription that bills twice in one month." });
    addCrewNote(data, { by: "sora", at: "2026-12-16T12:00:00.000Z", topic: "screens", from: "school", text: "Sora's own screen rule, already on her shelf." });
    const prompt = schoolPromptOf({ ...SORA, role: "Designer", job: "screens, layout and look" }, shelf, new Date("2026-12-17T10:00:00Z"));
    expect(prompt).toContain("From the crew notebook");
    expect(prompt).toContain("[carmina, 2026-12-16, keyboard accessibility] On any new screen, do a keys-only pass");
    expect(prompt).not.toContain("Flag a subscription");
    expect(prompt).not.toContain("Sora's own screen rule");
  });

  it("a house chat carries the notes that fit, and nothing when none do", () => {
    expect(houseContextOf("", "", "From the crew notebook:\n- a note")).toContain("From the crew notebook:\n- a note");
    expect(houseContextOf("", "")).not.toContain("crew notebook");
  });

  it("is role-driven, asks for a sourced log entry with its Helps line and a creation, and forbids made-up work", () => {
    const prompt = schoolPromptOf(SORA, freshFolder(), new Date("2026-12-14T10:00:00Z"));
    expect(prompt).toContain(CREW_MISSION);
    expect(prompt).toContain("get better at your role");
    expect(prompt).toContain("## 2026-12-14 <topic>");
    expect(prompt).toContain("`Title: <4 words max>`");
    expect(prompt).toContain("Sources:");
    expect(prompt).toContain(HELPS_LINE);
    expect(prompt).toContain("summaries/<topic>.md");
    expect(prompt).toContain("creations/<topic>/");
    expect(prompt).toContain("No placeholders, no mock content");
  });
});

describe("what a school run left", () => {
  it("says plainly when a run made nothing", () => {
    const shelf = freshFolder();
    const before = shelfSnapshotOf(shelf);
    const result = schoolResultOf(before, shelfSnapshotOf(shelf), "");
    expect(result).toEqual({ logged: false, helps: false, created: [] });
    expect(schoolWordsOf("sora", result, null, "exit 1")).toBe("crew school: sora made nothing this time, so nothing was saved (exit 1).");
  });

  it("names what was made, and what's missing", () => {
    const shelf = freshFolder();
    const before = shelfSnapshotOf(shelf);
    const log = `## 2026-12-14 color\nWarm next to cool.\nSources: https://example.com\n${HELPS_LINE} covers read better.\n`;
    put(shelf, "learned.md", log);
    put(shelf, "creations/color/wheel.svg", "<svg/>");
    const full = schoolResultOf(before, shelfSnapshotOf(shelf), log);
    expect(full).toEqual({ logged: true, helps: true, created: ["creations/color/wheel.svg"] });
    expect(schoolWordsOf("sora", full, "color contrast", "")).toBe("crew school: sora learned color contrast, made creations/color/wheel.svg");

    const logOnly = schoolResultOf(before, new Map([["learned.md", "1:1"]]), "## 2026-12-14 color\nno helps line");
    expect(schoolWordsOf("sora", logOnly, null, "")).toContain(`missing: no "${HELPS_LINE}" line, no creation`);
  });
});

describe("the crew's one library", () => {
  it("lists each agent's dated entries and files by kind", () => {
    const school = freshFolder();
    put(school, "school.json", "{}");
    put(school, "sora/learned-older.md", "## 2026-12-01 type\nSerifs.\n");
    put(school, "sora/learned.md", `# Sora\n\n## 2026-12-14 color\nWarm next to cool.\n${HELPS_LINE} covers.\n`);
    put(school, "sora/research/color/source.md", "abc");
    put(school, "sora/summaries/color.md", "ab");
    put(school, "sora/creations/color/wheel.svg", "<svg/>");
    put(school, "maya/learned.md", "");
    const library = libraryOf(school);
    expect(library.map((shelf) => shelf.agent)).toEqual(["maya", "sora"]);
    expect(library[0]).toEqual({ agent: "maya", entries: [], files: [] });
    expect(library[1].entries).toEqual([
      { date: "2026-12-01", text: "type\nSerifs." },
      { date: "2026-12-14", text: `color\nWarm next to cool.\n${HELPS_LINE} covers.` },
    ]);
    expect(library[1].files.map(({ path, kind, bytes }) => ({ path, kind, bytes }))).toEqual([
      { path: "research/color/source.md", kind: "research", bytes: 3 },
      { path: "summaries/color.md", kind: "summary", bytes: 2 },
      { path: "creations/color/wheel.svg", kind: "creation", bytes: 6 },
    ]);
    expect(libraryOf(join(school, "nowhere"))).toEqual([]);
  });

  it("drops summarized research always, then each agent's oldest research past its fair share", () => {
    const school = freshFolder();
    put(school, "sora/research/color/a.md", "x".repeat(100), 1);
    put(school, "sora/summaries/color.md", "x");
    put(school, "maya/research/calls/old.md", "x".repeat(400), 3);
    put(school, "maya/research/calls/new.md", "x".repeat(400), 1);
    put(school, "maya/creations/script.md", "x".repeat(50));
    // 1000 bytes shared by two agents: 500 each.
    expect(libraryTrimOf(school, 1000).drop.sort()).toEqual(["maya/research/calls/old.md", "sora/research/color/a.md"]);
    expect(libraryTrimOf(school, 10_000).drop).toEqual(["sora/research/color/a.md"]);

    const trashed: string[] = [];
    const kept = trimLibrary(school, 1000, (path) => {
      trashed.push(path);
      rmSync(path);
      return true;
    });
    expect(kept).toHaveLength(2);
    expect(libraryOf(school).flatMap((shelf) => shelf.files.map((file) => `${shelf.agent}/${file.path}`)).sort()).toEqual([
      "maya/creations/script.md",
      "maya/research/calls/new.md",
      "sora/summaries/color.md",
    ]);
  });

  it("files the money crew's shelf paths under the member's own shelf", () => {
    expect(libraryPathOf("maya", "research/calls/a.md")).toBe("maya/research/calls/a.md");
    expect(libraryPathOf("maya", "learned/calls.md")).toBe("maya/summaries/calls.md");
    expect(libraryPathOf("sora", "made/scene.py")).toBe("sora/creations/scene.py");
  });
});

describe("every crew member gets a daily school slot", () => {
  const SCRIPTS = new Set(["money:run", SCHOOL_SCRIPT, "crew:pulse", "crew:outreach"]);
  const busyWorld = (crewCount: number): ClockWorld => ({ buildable: ["boxcutter"], roundable: ["demo-day"], scripts: SCRIPTS, crewCount });

  /** Ticks the clock every 10 minutes from `from`, each job finishing before the next tick. */
  function day(from: Date, ticks: number, crewCount: number, start: ClockState = EMPTY_CLOCK_STATE, resting: (now: Date) => string | null = () => null) {
    let state = start;
    const jobs: ClockJob[] = [];
    for (let tick = 0; tick < ticks; tick += 1) {
      const now = new Date(from.getTime() + tick * 10 * 60 * 1000);
      tickClock({
        now,
        state,
        world: () => busyWorld(crewCount),
        resting: () => resting(now),
        stillRunning: () => false,
        startBuild: () => ({ started: true }),
        startRound: () => ({ started: true }),
        startScript: () => 1,
        save: (next) => {
          state = next;
        },
      });
      if (state.running !== null && state.running.startedAt === now.toISOString()) jobs.push(state.running.job);
    }
    return { jobs, state };
  }
  const isSchool = (job: ClockJob) => job.kind === "script" && job.script === SCHOOL_SCRIPT;

  it("jumps the queue once per member per day, never twice in a row, and builds, rounds and outreach keep moving", () => {
    const { jobs, state } = day(new Date(2026, 11, 14, 10, 0), 16, 3);
    expect(jobs[0]).toEqual({ kind: "script", script: "crew:pulse" });
    expect(jobs[1]).toEqual({ kind: "script", script: SCHOOL_SCRIPT });
    expect(jobs.slice(0, 7).filter(isSchool)).toHaveLength(3);
    expect(jobs.some((job, at) => isSchool(job) && at > 0 && isSchool(jobs[at - 1]))).toBe(false);
    expect(jobs.slice(0, 7)).toContainEqual({ kind: "script", script: "crew:outreach" });
    expect(jobs.slice(0, 7)).toContainEqual({ kind: "build", project: "boxcutter" });
    expect(state.schoolToday?.runs).toBeGreaterThanOrEqual(3);

    const nextDay = day(new Date(2026, 11, 15, 10, 0), 3, 3, { ...state, lastPulseAt: new Date(2026, 11, 15, 10, 0).toISOString() });
    expect(nextDay.jobs.slice(0, 2)).toContainEqual({ kind: "script", script: SCHOOL_SCRIPT });
    expect(nextDay.state.schoolToday?.day).toBe("2026-12-15");
  });

  it("still waits while the crew rests, and gives no slot when there's no crew", () => {
    expect(day(new Date(2026, 11, 14, 10, 0), 4, 3, EMPTY_CLOCK_STATE, () => "Resting: the window share is used up.").jobs).toEqual([]);
    const pulsed = { ...EMPTY_CLOCK_STATE, lastPulseAt: new Date(2026, 11, 14, 10, 0).toISOString(), slotsRan: { "crew:outreach@9": "2026-12-14" } };
    expect(nextJob(pulsed, new Date(2026, 11, 14, 10, 0), busyWorld(0))).toEqual({ kind: "build", project: "boxcutter" });
  });
});

describe("the mission", () => {
  it("keeps improvements in a worktree and says how training works", () => {
    expect(CREW_MISSION).toMatch(/git worktree.*never on the copy that works/);
    expect(CREW_MISSION).toMatch(/Training: .*learning log.*never tied to a project/);
  });
});


describe("rules are earned on real work", () => {
  const JOB_FILE = ["---", "name: sora", "crew: \"build\"", "---", "", "# Sora, Designer", "", "## Seasoning", "", "- Keep it calm.", ""].join("\n");
  const HEADER = "Rules you've proven on real work. Follow them on every job. A rule you're trying out becomes a proven one after it helps on two real jobs: when one changes what you do, end your reply with `USED: <its lesson> | <what it changed>`.";
  const rule = (name: string, promoted = "2026-12-01") => ({ lesson: name, rule: `Rule for ${name}.`, promoted });
  const used = (lesson: string, at: string) => ({ at, lesson, rule: "" });

  it("puts the block right under the title the first time, leaving the rest as it was", () => {
    const written = jobFileWithLessons(JOB_FILE, [{ lesson: "ux-laws", rule: "Give every screen one thing that stands out." }]);
    expect(written.startsWith("---\nname: sora\ncrew: \"build\"\n---\n\n# Sora, Designer\n\n" + LESSONS_START)).toBe(true);
    expect(written).toContain(`## What I've learned\n\n${HEADER}\n\n- Give every screen one thing that stands out.\n${LESSONS_END}`);
    expect(written.replace(/\n\n<!-- lessons:start -->[\s\S]*<!-- lessons:end -->/, "")).toBe(JOB_FILE);
  });

  it("says none yet when no rule is earned, and rewrites only what sits between the markers", () => {
    const once = jobFileWithLessons(JOB_FILE, [rule("old")]);
    const empty = jobFileWithLessons(once, []);
    expect(empty).toContain(`${HEADER}\n\nNone yet. Your first rule comes after a lesson helps on two real jobs.\n${LESSONS_END}`);
    expect(empty).not.toContain("Rule for old.");
    expect(empty.split(LESSONS_START)[0]).toBe(once.split(LESSONS_START)[0]);
    expect(empty.split(LESSONS_END)[1]).toBe(once.split(LESSONS_END)[1]);
    expect(jobFileWithLessons(empty, [])).toBe(empty);
  });

  it("promotes a candidate only after two separate real uses of its lesson", () => {
    const candidates = [{ lesson: "recurring-charges", rule: "Flag a repeat charge." }];
    expect(rulesEarned([], candidates, [used("Recurring charges", "2026-12-15T10:00:00Z")], "2026-12-15")).toEqual({ rules: [], candidates });
    const doubled = [used("recurring-charges", "2026-12-15T10:00:00Z"), used("recurring-charges", "2026-12-15T10:00:00Z")];
    expect(rulesEarned([], candidates, doubled, "2026-12-15").rules).toEqual([]);
    const twice = [used("Recurring charges", "2026-12-15T10:00:00Z"), { at: "2026-12-16T09:00:00Z", lesson: "something else", rule: "Flag a repeat charge." }];
    expect(rulesEarned([], candidates, twice, "2026-12-16")).toEqual({ rules: [{ ...candidates[0], promoted: "2026-12-16" }], candidates: [] });
  });

  it("keeps at most five rules: the least-used drops back to candidates, never on a tie", () => {
    const full = ["a", "b", "c", "d", "e"].map((name) => rule(name));
    const usesOfEach = (counts: Record<string, number>) => Object.entries(counts).flatMap(([name, count]) => Array.from({ length: count }, (_, at) => used(name, `2026-12-0${at + 1}T00:00:00Z`)));
    const hits = usesOfEach({ a: 3, b: 2, c: 4, d: 3, e: 3, fresh: 3 });
    const after = rulesEarned(full, [{ lesson: "fresh", rule: "Rule for fresh." }], hits, "2026-12-15");
    expect(after.rules.map((each) => each.lesson)).toEqual(["a", "c", "d", "e", "fresh"]);
    expect(after.rules).toHaveLength(RULES_AT_MOST);
    expect(after.candidates).toEqual([{ lesson: "b", rule: "Rule for b." }]);
    expect(rulesEarned(after.rules, after.candidates, hits, "2026-12-16")).toEqual(after);
    const tied = rulesEarned(full, [{ lesson: "fresh", rule: "Rule for fresh." }], usesOfEach({ a: 3, b: 2, c: 4, d: 3, e: 3, fresh: 2 }), "2026-12-15");
    expect(tied.rules).toEqual(full);
  });

  it("reads the Rule: line and keeps candidates without doubles", () => {
    expect(newRuleOf("Did it.\nRule: Test both sides of every edge.\nLEARNED: edges")).toBe("Test both sides of every edge.");
    expect(newRuleOf("Rule: `Say why.`")).toBe("Say why.");
    expect(newRuleOf("LEARNED: nothing")).toBeNull();
    const first = "Count one line before a screen's text ships, and keep it to eighty characters or fewer so it reads easily.";
    expect(newRuleOf(`Rule: ${first} ${"Then check the gaps ".repeat(10)}`)).toBe(first);
    expect(newRuleOf(`Rule: ${"check the gaps and ".repeat(20)}`)).toMatch(/ (check|the|gaps|and)\.$/);
    expect(candidatesWith([{ lesson: "x", rule: "Same rule." }], { lesson: "y", rule: "same rule" })).toHaveLength(1);
  });

  it("saves rules with their promotion day and redraws the job file when one is earned", () => {
    const folder = freshFolder();
    const jobFilePath = join(folder, "sora.md");
    writeFileSync(jobFilePath, JOB_FILE);
    saveCandidates(folder, [{ lesson: "ux-laws", rule: "One thing stands out." }, { lesson: "color", rule: "Check contrast." }]);
    writeFileSync(join(folder, "used.jsonl"), [used("ux-laws", "2026-12-15T10:00:00Z"), used("UX laws", "2026-12-16T10:00:00Z"), used("color", "2026-12-16T11:00:00Z")].map((line) => JSON.stringify(line)).join("\n") + "\nnot json\n");
    expect(promoteEarned(folder, jobFilePath, "2026-12-16")).toEqual([{ lesson: "ux-laws", rule: "One thing stands out.", promoted: "2026-12-16" }]);
    expect(readFileSync(join(folder, "rules.md"), "utf8")).toBe("- One thing stands out. (lesson: ux-laws; promoted 2026-12-16)\n");
    expect(rulesIn(folder)).toEqual([{ lesson: "ux-laws", rule: "One thing stands out.", promoted: "2026-12-16" }]);
    expect(candidatesIn(folder)).toEqual([{ lesson: "color", rule: "Check contrast." }]);
    expect(readFileSync(jobFilePath, "utf8")).toContain("- One thing stands out.\n\nTrying out (lesson in brackets):\n- Check contrast. [color]\n" + LESSONS_END);
    expect(promoteEarned(folder, jobFilePath, "2026-12-17")).toEqual([]);
  });

  it("shows up to twenty rules being tried, most uses first, then newest", () => {
    const trying = Array.from({ length: 23 }, (_, at) => ({ lesson: `l${at}`, rule: `Rule ${at}.` }));
    const shown = tryingLinesOf(trying, trying.map((_, at) => (at === 0 ? 1 : at === 4 ? 2 : 0))).slice(2);
    expect(shown).toHaveLength(20);
    expect(shown.slice(0, 4)).toEqual(["- Rule 4. [l4]", "- Rule 0. [l0]", "- Rule 22. [l22]", "- Rule 21. [l21]"]);
    expect(tryingLinesOf([], [])).toEqual([]);
  });

  it("redraws the job file in order of the uses on the shelf", () => {
    const folder = freshFolder();
    const jobFilePath = join(folder, "sora.md");
    writeFileSync(jobFilePath, JOB_FILE);
    saveCandidates(folder, [{ lesson: "a", rule: "First." }, { lesson: "b", rule: "Second." }, { lesson: "c", rule: "Third." }]);
    writeFileSync(join(folder, "used.jsonl"), `${JSON.stringify(used("a", "2026-12-15T10:00:00Z"))}\n`);
    saveRules(folder, jobFilePath, []);
    expect(readFileSync(jobFilePath, "utf8")).toContain("- First. [a]\n- Third. [c]\n- Second. [b]\n" + LESSONS_END);
  });

  it("counts a use named by the rule's opening words or its [lesson], only when one rule fits", () => {
    const scope = { lesson: "scope-check", rule: "Before handing over a step, list changed files with `git status` and check each against Scope." };
    const tests = { lesson: "ran-tests", rule: "Before handing over a step, list the tests that ran." };
    const count = (name: string, rule: typeof scope, older: typeof scope[] = []) => usesOf(rule, usesMatched([used(name, "2026-12-15T10:00:00Z")], [scope, tests], older));
    expect(count("Before handing over a step, list changed files", scope)).toBe(1);
    expect(count("Before handing over a step, list changed files", tests)).toBe(0);
    expect(count("the scope rule [scope-check]", scope)).toBe(1);
    // Fits two rules, too short, a half word, and other words than the rule's: none of them count.
    for (const name of ["Before handing over a step, list", "Before handing over a step", "Before handing over a step, list changed fil", "list changed files with git status and check"]) {
      expect([count(name, scope), count(name, tests)]).toEqual([0, 0]);
    }
    const oldWords = { lesson: "scope-check", rule: "Before a handover, go through every single changed file." };
    expect(count("Before a handover, go through every single", scope)).toBe(0);
    expect(count("Before a handover, go through every single", scope, [oldWords])).toBe(1);
  });

  it("promotes on a loosely named use, and never on a line that says nothing changed", () => {
    const folder = freshFolder();
    const jobFilePath = join(folder, "sora.md");
    saveCandidates(folder, [{ lesson: "color", rule: "Check every color on its background before shipping." }]);
    const lines = [used("color", "2026-12-15T10:00:00Z"), { ...used("color", "2026-12-16T10:00:00Z"), how: "none; the check was blocked" }];
    const save = () => writeFileSync(join(folder, "used.jsonl"), lines.map((line) => JSON.stringify(line)).join("\n"));
    save();
    expect(usedLinesIn(folder)).toHaveLength(1);
    expect(promoteEarned(folder, jobFilePath, "2026-12-16")).toEqual([]);
    lines.push(used("Check every color on its background", "2026-12-17T10:00:00Z"));
    save();
    expect(promoteEarned(folder, jobFilePath, "2026-12-17").map((rule) => rule.lesson)).toEqual(["color"]);
  });

  it("moves unproven rules back to candidates, each under its lesson's topic", () => {
    const folder = freshFolder();
    const jobFilePath = join(folder, "jig.md");
    writeFileSync(jobFilePath, jobFileWithLessons(JOB_FILE, [{ lesson: "", rule: "Old one." }, { lesson: "", rule: "Old two." }]));
    writeFileSync(join(folder, "rules.md"), "- Old one.\n- Old two.\n");
    writeFileSync(join(folder, "learned.md"), "## 2026-12-15 premortem\nstuff\n## 2026-12-15 outside-view\nmore\n");
    rulesMovedToCandidates(folder, jobFilePath);
    expect(rulesIn(folder)).toEqual([]);
    expect(candidatesIn(folder)).toEqual([{ lesson: "premortem", rule: "Old one." }, { lesson: "outside-view", rule: "Old two." }]);
    const jobFile = readFileSync(jobFilePath, "utf8");
    expect(jobFile).toContain("None yet. Your first rule comes after a lesson helps on two real jobs.\n\nTrying out (lesson in brackets):\n- Old two. [outside-view]\n- Old one. [premortem]\n" + LESSONS_END);
    expect(jobFile.split(LESSONS_END)[1]).toBe(jobFileWithLessons(JOB_FILE, []).split(LESSONS_END)[1]);
  });

  it("shows the member their rules and candidates and asks for a Rule: line", () => {
    const folder = freshFolder();
    saveRules(folder, join(folder, "none.md"), [rule("a")]);
    saveCandidates(folder, [{ lesson: "b", rule: "Rule for b." }]);
    const prompt = schoolPromptOf(SORA, folder, new Date("2026-12-14T10:00:00Z"));
    expect(prompt).toContain("1. Rule for a.");
    expect(prompt).toContain("- Rule for b. (lesson: b)");
    expect(prompt).toContain("`Rule: <the rule>`");
    expect(prompt).not.toContain("Replaces:");
  });
});

describe("crew school goals", () => {
  const goals = [
    { goal: "Learn spaced repetition", kind: "learning", steps: 4, done: 1, updated: "2026-12-01" },
    { goal: "Write 3 stories", kind: "my own growth", steps: 2, done: 2, updated: "2026-12-01" },
  ];

  it("reads the goal number, and nothing for none or no line", () => {
    expect(goalPickOf("Rule: x\nGoal: 2\nLEARNED: y")).toBe(2);
    expect(goalPickOf("Goal: `1`")).toBe(1);
    expect(goalPickOf("Goal: none")).toBeNull();
    expect(goalPickOf("LEARNED: y")).toBeNull();
    expect(goalPickOf("My Goal: 3 was hard")).toBeNull();
  });

  it("shows live goals numbered in the prompt and asks for a Goal line", () => {
    const folder = freshFolder();
    put(folder, "goals.json", JSON.stringify(goals));
    expect(goalsIn(folder)).toMatchObject(goals);
    const prompt = schoolPromptOf({ name: "neo", role: "Tutor", job: "teaches" }, folder, new Date("2026-12-15T12:00:00Z"));
    expect(prompt).toContain("1. Learn spaced repetition (learning, 1 of 4 done)");
    expect(prompt).not.toContain("Write 3 stories");
    expect(prompt).toContain("`Goal: <number>`");
  });
});
