import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CREW_MISSION } from "../../config/crew-mission";
import { afterTaskOf, saveAfterTask } from "../../scripts/crew/after-task.mjs";
import { withoutLessonsPromptOf } from "../../scripts/crew/role-check";
import { SCHOOL_TRIES_A_DAY, candidatesIn, jobLessonsIn, nextMemberOf, owedTodayOf, promoteEarned, saveCandidates, schoolPromptOf, withTryStarted } from "../../scripts/crew/school";
import { EMPTY_CLOCK_STATE, nextJob } from "../../scripts/hub/crew-clock";
import { fileAfterTask, finalWordsOf } from "../../scripts/hub/crew-hook.mjs";
import { membersNamedIn } from "../../scripts/hub/hall";
import { hubEventsFileOf } from "../../scripts/hub/hub-events";
import { NOTES_END, NOTES_START, askOwnerOf, crewFeedbackIn, jobFileWithNotes, keepCrewNote, sendBack, unroutedNotesFileOf } from "../../scripts/hub/send-back";
import { appendCapped } from "../../lib/hub/capped-log";
import { workshopOf } from "../../scripts/hub/workshop";
import type { CrewAgent } from "../../scripts/hub/crew";

// Keani's standing order: every note goes back to the agent who made the
// thing, lands where it learns from it, and nothing ends in a dead end.

const folders: string[] = [];
const freshFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), "training-loop-"));
  folders.push(folder);
  return folder;
};
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const JOB_FILE = ["---", "name: mello", "crew: \"build\"", "---", "", "# Mello, Reviewer", "", "<!-- lessons:start -->", "## What I've learned", "<!-- lessons:end -->", "", "## Job", "- Review.", ""].join("\n");
const member = (name: string) => ({ name, role: "Crew", job: "" });

describe("after every task: USED and LESSON lines land on the member's shelf", () => {
  it("reads the lines and skips none, padding and empty ones", () => {
    const reply = "Done.\nUSED: test pyramid | wrote the small test first\n- USED: `color` — checked contrast\nUSED: none\nLESSON: Ask for the screenshot before calling it fixed.\nLESSON: nothing";
    expect(afterTaskOf(reply)).toEqual({
      used: [{ lesson: "test pyramid", how: "wrote the small test first" }, { lesson: "color", how: "checked contrast" }],
      lessons: ["Ask for the screenshot before calling it fixed."],
    });
    expect(afterTaskOf("All done, nothing to log.")).toEqual({ used: [], lessons: [] });
  });

  it("skips a USED line whose change was nothing, without costing a real one its place", () => {
    const reply = "USED: a | none; git status was blocked\nUSED: b | Nothing changed\nUSED: c | n/a\nUSED: none | no rule fit\nUSED: d | nonetheless caught one";
    expect(afterTaskOf(reply).used).toEqual([{ lesson: "d", how: "nonetheless caught one" }]);
  });

  it("files them for a real member only, and two uses earn the candidate its rule", () => {
    const school = freshFolder();
    const shelf = join(school, "mello");
    mkdirSync(shelf);
    saveCandidates(shelf, [{ lesson: "review-labels", rule: "Label every note must-fix or nit." }]);
    expect(saveAfterTask(school, "mello", "agent-hub", "USED: review-labels | labelled each note", new Date("2026-12-15T10:00:00Z"))).toBe(1);
    expect(saveAfterTask(school, "mello", "rag-by-hand", "USED: Review labels | split must-fix from nits\nLESSON: Check the tests ran.", new Date("2026-12-16T10:00:00Z"))).toBe(2);
    expect(saveAfterTask(school, "../evil", "x", "USED: a | b")).toBe(0);
    expect(saveAfterTask(school, "nobody", "x", "USED: a | b")).toBe(0);
    expect(existsSync(join(school, "nobody"))).toBe(false);
    expect(jobLessonsIn(shelf)).toEqual(["2026-12-16 (rag-by-hand): Check the tests ran."]);
    const jobFile = join(school, "mello.md");
    writeFileSync(jobFile, JOB_FILE);
    expect(promoteEarned(shelf, jobFile, "2026-12-16").map((rule) => rule.rule)).toEqual(["Label every note must-fix or nit."]);
    expect(candidatesIn(shelf)).toEqual([]);
    expect(readFileSync(jobFile, "utf8")).toContain("- Label every note must-fix or nit.\n<!-- lessons:end -->");
  });

  it("the crew hook files the closing reply of a finished subagent", () => {
    const data = freshFolder();
    mkdirSync(join(data, "crew-school", "jig"), { recursive: true });
    const transcript = join(data, "agent.jsonl");
    const turn = { type: "assistant", message: { content: [{ type: "text", text: "Two holes.\nUSED: outside-view | sized the plan from past steps" }] } };
    writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { content: "go" } })}\n${JSON.stringify(turn)}\n`);
    expect(finalWordsOf(transcript)).toContain("USED: outside-view");
    fileAfterTask(join(data, "crew.json"), "jig", "agent-hub", transcript);
    const used = JSON.parse(readFileSync(join(data, "crew-school", "jig", "used.jsonl"), "utf8"));
    expect(used).toMatchObject({ lesson: "outside-view", how: "sized the plan from past steps", project: "agent-hub" });
  });

  it("the crew hook files a SubagentHandback report, past its tool_result turn", () => {
    const data = freshFolder();
    mkdirSync(join(data, "crew-school", "hexx"), { recursive: true });
    const transcript = join(data, "agent.jsonl");
    const report = "Built the fix.\nTests pass.\nUSED: read-the-shape | checked a real transcript first\nLESSON: Crew replies live in the hand-back call.";
    // Shaped like a real subagent transcript: one line per content block, then the tool_result and an attachment.
    const lines = [
      { type: "user", message: { role: "user", content: "Build step 3." } },
      { type: "assistant", message: { id: "msg_earlier", role: "assistant", content: [{ type: "text", text: "USED: stale | from a mid-run turn" }] } },
      { type: "assistant", message: { id: "msg_earlier", role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "true" } }] } },
      { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "" }] } },
      { type: "assistant", message: { id: "msg_closing", role: "assistant", content: [{ type: "text", text: "Handing back." }] } },
      { type: "assistant", message: { id: "msg_closing", role: "assistant", content: [{ type: "tool_use", id: "toolu_2", name: "SubagentHandback", input: { message: report }, caller: { type: "direct" } }] } },
      { type: "user", toolEndsTurn: true, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_2", content: [{ type: "text", text: "{\"success\":true,\"message\":\"Report delivered to your caller.\"}" }] }] } },
      { type: "attachment", attachment: { type: "hook_success" } },
    ];
    writeFileSync(transcript, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
    expect(finalWordsOf(transcript)).toBe(`Handing back.\n${report}`);
    fileAfterTask(join(data, "crew.json"), "hexx", "agent-hub", transcript);
    const used = readFileSync(join(data, "crew-school", "hexx", "used.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(used).toEqual([expect.objectContaining({ lesson: "read-the-shape", how: "checked a real transcript first", project: "agent-hub" })]);
    expect(jobLessonsIn(join(data, "crew-school", "hexx"))).toEqual([expect.stringContaining("(agent-hub): Crew replies live in the hand-back call.")]);
  });

  it("the house-chat carrier files a finished reply, and not a failed one", () => {
    const data = freshFolder();
    mkdirSync(join(data, "crew-school", "hexx"), { recursive: true });
    const carry = (result: object, name: string) => {
      const files = { streamFile: join(data, `${name}.stream`), logFile: join(data, `${name}.log`), doneFile: join(data, `${name}.done`) };
      const command = [process.execPath, "-e", `console.log(${JSON.stringify(JSON.stringify({ type: "result", ...result }))})`];
      spawnSync(process.execPath, [join(process.cwd(), "scripts", "hub", "carry-chat.mjs"), JSON.stringify({ runId: name, folder: data, command, ...files, timeoutMs: 20_000, notice: null, crewShelf: { folder: join(data, "crew-school"), agent: "hexx", project: "kite" } })], { timeout: 30_000 });
      expect(existsSync(files.doneFile)).toBe(true);
    };
    carry({ result: "Built it.\nLESSON: Read the plan's Scope first.", is_error: false }, "ok");
    carry({ result: "LESSON: should not land", is_error: true }, "failed");
    expect(jobLessonsIn(join(data, "crew-school", "hexx"))).toEqual([expect.stringContaining("(kite): Read the plan's Scope first.")]);
  });

  it("every hub prompt asks for the lines", () => {
    expect(CREW_MISSION).toContain("USED: <lesson> | <what it changed>");
    expect(CREW_MISSION).toContain("LESSON: <one line>");
  });
});

describe("Keani's notes land with the member who made the thing", () => {
  it("draws the notes block after the lessons block, then redraws it in place", () => {
    const once = jobFileWithNotes(JOB_FILE, ["2026-12-16 EDIT on \"Reply\" (inbox): shorter"]);
    expect(once.indexOf(NOTES_START)).toBeGreaterThan(once.indexOf("<!-- lessons:end -->"));
    expect(once.indexOf(NOTES_END)).toBeLessThan(once.indexOf("## Job"));
    const twice = jobFileWithNotes(once, ["a", "b"]);
    expect(twice.split(NOTES_START)).toHaveLength(2);
    expect(twice).toContain("- a\n- b\n" + NOTES_END);
    expect(jobFileWithNotes(JOB_FILE, [])).toBe(JOB_FILE);
    expect(withoutLessonsPromptOf(twice)).not.toContain("Keani's notes");
  });

  it("keeps the note on the shelf and in the agent file, every kind worded plainly", () => {
    const data = freshFolder();
    const home = freshFolder();
    mkdirSync(join(home, "agents"));
    mkdirSync(join(data, "crew-school", "mello"), { recursive: true });
    writeFileSync(join(home, "agents", "mello.md"), JOB_FILE);
    keepCrewNote(data, home, "mello", { at: "2026-12-16T10:00:00Z", project: "kite", title: "Review", stamp: "go", note: "good, but shorter next time" });
    keepCrewNote(data, home, "mello", { at: "2026-12-16T11:00:00Z", project: "hall", title: "", stamp: "note", note: "Mello reviews every money step" });
    expect(crewFeedbackIn(join(data, "crew-school", "mello"))).toEqual([
      "2026-12-16 OK, with a note on \"Review\" (kite): good, but shorter next time",
      "2026-12-16 NOTE (hall): Mello reviews every money step",
    ]);
    expect(readFileSync(join(home, "agents", "mello.md"), "utf8")).toContain("- 2026-12-16 NOTE (hall): Mello reviews every money step\n" + NOTES_END);
  });

  it("a note on a go reaches the owner's training with no rework; one nobody made shows in the workshop", () => {
    const data = freshFolder();
    const home = freshFolder();
    const desk = { chatsFolder: join(data, "chats"), claudeHome: home, now: new Date("2026-12-16T10:00:00Z") } as unknown as Parameters<typeof sendBack>[0];
    const ask = (agent: string) => ({ project: "kite", lineId: "7", title: "Post draft", line: { agent, request: "r1", what: "Post draft" } }) as unknown as Parameters<typeof sendBack>[1];
    const go = { choice: { id: "approve", label: "Approve" }, role: "go", needsNote: false, words: "APPROVE" } as unknown as Parameters<typeof sendBack>[2];
    mkdirSync(join(data, "crew-school", "mars"), { recursive: true });
    expect(sendBack(desk, ask("mars"), go, "love it, keep the hook")).toBeNull();
    expect(crewFeedbackIn(join(data, "crew-school", "mars"))).toEqual(["2026-12-16 OK, with a note on \"Post draft\" (kite): love it, keep the hook"]);
    expect(sendBack(desk, ask("system"), go, "who wrote this?")).toBeNull();
    const events = readFileSync(hubEventsFileOf(desk.chatsFolder), "utf8");
    expect(events).toContain("\"kind\":\"note_kept\"");
    expect(events).toContain("\"kind\":\"note_unrouted\"");
    expect(workshopOf(data, desk.now).items.map((item) => item.title)).toContain("A note of yours reached nobody on the crew (kite)");
  });

  it("a note to a name that isn't on the crew is kept as unrouted, never filed, and no shelf is made", () => {
    const data = freshFolder();
    const home = freshFolder();
    mkdirSync(join(data, "crew-school", "mars"), { recursive: true });
    const desk = { chatsFolder: join(data, "chats"), claudeHome: home, now: new Date("2026-12-16T10:00:00Z") } as unknown as Parameters<typeof sendBack>[0];
    const ask = { project: "kite", lineId: "8", title: "Ghost draft", line: { agent: "claude", request: "r2", what: "Ghost draft" } } as unknown as Parameters<typeof sendBack>[1];
    const go = { choice: { id: "approve", label: "Approve" }, role: "go", needsNote: false, words: "APPROVE" } as unknown as Parameters<typeof sendBack>[2];
    expect(sendBack(desk, ask, go, "shorter please")).toBeNull();
    expect(existsSync(join(data, "crew-school", "claude"))).toBe(false);
    expect(readFileSync(unroutedNotesFileOf(data), "utf8")).toContain('"to":"claude","note":"shorter please"');
    const events = readFileSync(hubEventsFileOf(desk.chatsFolder), "utf8");
    expect(events).toContain("\"kind\":\"note_unrouted\"");
    expect(events).not.toContain("training");
    expect(keepCrewNote(data, home, "ghost", { at: "2026-12-16T10:00:00Z", project: "hall", title: "", stamp: "note", note: "hi" })).toBe(false);
    expect(existsSync(join(data, "crew-school", "ghost"))).toBe(false);
    expect(askOwnerOf({ project: "kite", line: { agent: "claude" } } as Parameters<typeof askOwnerOf>[0], ["mars"])).toBeNull();
    expect(askOwnerOf({ project: "kite", line: { agent: "mars" } } as Parameters<typeof askOwnerOf>[0], ["mars"])).toBe("mars");
  });

  it("a log on a crew shelf that doesn't exist fails loudly instead of making the folder", () => {
    const data = freshFolder();
    const file = join(data, "crew-school", "claude", "feedback.jsonl");
    expect(() => appendCapped(file, { note: "x" })).toThrow(/isn't on the crew/);
    expect(existsSync(join(data, "crew-school", "claude"))).toBe(false);
    appendCapped(join(data, "plain", "log.jsonl"), { note: "x" });
    expect(existsSync(join(data, "plain", "log.jsonl"))).toBe(true);
  });

  it("a hall note reaches the members it names, by whole call names only", () => {
    const crew = [
      { name: "neo", display: "Neo", role: "Sensei", description: "", callNames: ["neo"] },
      { name: "carmina", display: "C", role: "Tester", description: "", callNames: ["carmina", "c"] },
      { name: "maya", display: "Maya", role: "Researcher", description: "", callNames: ["maya"] },
    ] as CrewAgent[];
    expect(membersNamedIn("Neo writes the lesson content, C tests it.", crew).map((agent) => agent.name)).toEqual(["neo"]);
    expect(membersNamedIn("A neon sign idea", crew)).toEqual([]);
  });

  it("school starts from Keani's notes and the member's own job lessons", () => {
    const shelf = freshFolder();
    writeFileSync(join(shelf, "feedback.jsonl"), `${JSON.stringify({ at: "2026-12-16T10:00:00Z", project: "kite", title: "Reply", stamp: "edit", note: "too long" })}\n`);
    writeFileSync(join(shelf, "jobs.jsonl"), `${JSON.stringify({ at: "2026-12-16T11:00:00Z", project: "kite", lesson: "Lead with the ask." })}\n`);
    const prompt = schoolPromptOf(member("big-bro"), shelf, new Date("2026-12-16T12:00:00Z"));
    expect(prompt).toContain("today's lesson starts from it");
    expect(prompt).toContain("2026-12-16 EDIT on \"Reply\" (kite): too long");
    expect(prompt).toContain("2026-12-16 (kite): Lead with the ask.");
  });
});

describe("every member gets a daily school slot, even after a run that made nothing", () => {
  const crew = ["benjamin", "mello", "neo"].map(member);
  const now = new Date(2026, 11, 16, 12);
  const earlier = new Date(2026, 11, 16, 8);

  it("owes a slot to whoever hasn't studied today, and one retry after a run that made nothing", () => {
    const fresh = { runs: 0, last: {} };
    expect(owedTodayOf(crew, fresh, now).map((one) => one.name)).toEqual(["benjamin", "mello", "neo"]);
    const ranBefore = { runs: 2, last: { benjamin: earlier.toISOString(), neo: earlier.toISOString() } };
    expect(owedTodayOf(crew, ranBefore, now).map((one) => one.name)).toEqual(["mello"]);
    const failed = withTryStarted(ranBefore, "mello", earlier);
    expect(owedTodayOf(crew, failed, now).map((one) => one.name)).toEqual(["mello"]);
    expect(nextMemberOf(crew, failed, now)?.name).toBe("mello");
    let twice = failed;
    for (let at = 1; at < SCHOOL_TRIES_A_DAY; at += 1) twice = withTryStarted(twice, "mello", earlier);
    expect(owedTodayOf(crew, twice, now)).toEqual([]);
    const worked = { ...failed, tries: { mello: { ...failed.tries!.mello, ok: true } } };
    expect(owedTodayOf(crew, worked, now)).toEqual([]);
    expect(owedTodayOf(crew, worked, new Date(2026, 11, 17, 9)).map((one) => one.name)).toEqual(["benjamin", "mello", "neo"]);
  });

  it("the clock keeps a school slot open while a member is owed one, whatever the run count says", () => {
    const state = { ...EMPTY_CLOCK_STATE, lastPulseAt: now.toISOString(), schoolToday: { day: "2026-12-16", runs: 3 } };
    const world = { buildable: ["kite"], roundable: [], scripts: new Set(["crew:school"]), crewCount: 3 };
    expect(nextJob(state, now, { ...world, schoolOwed: 1 })).toEqual({ kind: "script", script: "crew:school" });
    expect(nextJob(state, now, { ...world, schoolOwed: 0 })).toEqual({ kind: "build", project: "kite" });
    expect(nextJob({ ...state, lastWasSchool: true }, now, { ...world, schoolOwed: 1 })).toEqual({ kind: "build", project: "kite" });
  });
});
