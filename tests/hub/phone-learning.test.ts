import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROLE_CHECKS } from "../../config/role-checks";
import { changeWordsOf } from "../../phone/learning.js";
import { checkProofOf, lessonOf, memberProofOf, notesProofOf, phoneLearningOf, topicSlugOf } from "../../scripts/hub/phone-learning";

const entry = [
  "source-checking",
  "",
  "Learned SIFT, a four-move way to check a claim. The big idea is lateral reading. Two pages blocked my fetch.",
  "",
  "Sources:",
  "- https://hapgood.us/sift/",
  "",
  "Helps the operation: every claim I hand the crew gets a clear trail.",
].join("\n");

describe("learning by crew member", () => {
  it("reads a lesson as topic, a two-sentence summary and why", () => {
    expect(lessonOf(entry)).toEqual({
      topic: "source-checking",
      summary: "Learned SIFT, a four-move way to check a claim. The big idea is lateral reading.",
      why: "every claim I hand the crew gets a clear trail.",
    });
    expect(lessonOf("just a topic")).toEqual({ topic: "just a topic", summary: "", why: "" });
  });

  it("clips a long reason at a word", () => {
    const why = lessonOf(`t\n\nHelps the operation: ${"word ".repeat(80)}`).why;
    expect(why.length).toBeLessThanOrEqual(204);
    expect(why.endsWith("word...")).toBe(true);
  });

  it("gives each member a lesson count and newest date", () => {
    const learning = phoneLearningOf("unused", () => [
      { agent: "maya", entries: [{ date: "2026-12-01", text: "old" }, { date: "2026-12-15", text: entry }], files: [] },
    ]);
    expect(learning.crew[0]).toMatchObject({ agent: "maya", lessons: 2, newest: "2026-12-15" });
    expect(learning.crew[0].entries[0]).toMatchObject({ topic: "source-checking", why: "every claim I hand the crew gets a clear trail." });
  });

  it("puts each file under the lesson it came from, the rest in other files", () => {
    const file = (path: string, changedMs = 1) => ({ path, kind: "creation" as const, bytes: 10, changedMs });
    const learning = phoneLearningOf("unused", () => [
      {
        agent: "benjamin",
        entries: [
          { date: "2026-12-14", text: "Test Pyramid\n\nDrew it. See creations/drawing.svg for the picture." },
          { date: "2026-12-15", text: "Recurring-Charges\n\nLearned how subscriptions differ from duplicates." },
        ],
        files: [file("summaries/recurring-charges.md", 2), file("creations/recurring-charges/checklist.md", 3), file("creations/drawing.svg"), file("summaries/test-pyramid.md"), file("research/stray.md")],
      },
    ]);
    const [newest, older] = learning.crew[0].entries;
    expect(newest.files.map((one) => one.path)).toEqual(["creations/recurring-charges/checklist.md", "summaries/recurring-charges.md"]);
    expect(older.files.map((one) => one.path)).toEqual(["creations/drawing.svg", "summaries/test-pyramid.md"]);
    expect(learning.crew[0].files.map((one) => one.path)).toEqual(["research/stray.md"]);
  });

  it("makes a topic into the slug its files use", () => {
    expect(topicSlugOf("Recurring-Charges")).toBe("recurring-charges");
    expect(topicSlugOf(" test pyramid! ")).toBe("test-pyramid");
  });
});

describe("proof the crew learns", () => {
  const task = (id: string, pass: boolean) => ({ id, pass, missed: [], said: pass ? "right" : "wrong" });
  const run = (at: string, passes: boolean[], checks = "v1") => ({
    at,
    model: "haiku",
    checks,
    passed: passes.filter(Boolean).length,
    total: passes.length,
    score: 0,
    tasks: passes.map((pass, index) => task(["wrong-order", "bad-math"][index], pass)),
    costUsd: 0.001,
  });
  const lessons = [
    { date: "2026-12-14", text: "estimates\n\nOld lesson." },
    { date: "2026-12-18", text: "ordering\n\nBuild what others read from first. Then the rest." },
    { date: "2026-12-20", text: "dependency-graphs\n\nDraw what needs what." },
  ];

  it("is empty with no checks", () => {
    expect(checkProofOf([], lessons)).toEqual({ runs: [], latest: null, change: null, flips: [] });
  });

  it("shows the score over time, the change and the flip with the lesson logged just before", () => {
    const proof = checkProofOf([run("2026-12-15T12:00:00Z", [false, true]), run("2026-12-22T12:00:00Z", [true, true])], lessons, ROLE_CHECKS.jig);
    expect(proof.runs).toEqual([{ date: "2026-12-15", passed: 1, total: 2 }, { date: "2026-12-22", passed: 2, total: 2 }]);
    expect(proof.change).toBe(1);
    expect(proof.flips).toEqual([{ date: "2026-12-22", title: "Finds the step that must go first", to: "pass", lesson: { date: "2026-12-20", topic: "dependency-graphs", summary: "Draw what needs what." } }]);
    expect(proof.latest?.tasks[0]).toMatchObject({ title: "Finds the step that must go first", bar: "Names step 3 (the table the page reads from)", pass: true });
  });

  it("says when no lesson was logged between two checks, and marks a slip", () => {
    const proof = checkProofOf([run("2026-12-21T12:00:00Z", [true, true]), run("2026-12-28T12:00:00Z", [true, false])], lessons);
    expect(proof.flips).toEqual([{ date: "2026-12-28", title: "bad-math", to: "fail", lesson: null }]);
    expect(proof.change).toBe(-1);
  });

  it("compares only runs of the same tasks", () => {
    const proof = checkProofOf([run("2026-12-15T12:00:00Z", [false, false], "old"), run("2026-12-22T12:00:00Z", [true, true])], lessons);
    expect(proof.runs).toHaveLength(1);
    expect(proof.change).toBeNull();
    expect(proof.flips).toEqual([]);
  });

  const note = { at: "2026-12-16T12:00:00.000Z", project: "approval-desk", title: "Reply to Dana", stamp: "edit", note: "Lead with the ask." };
  const sent = { ...note, kind: "sent_back" as const, id: "s1", request: "row-1", askLineId: "l1", choice: "edit", stamp: "edit" as const, agent: "big-bro", to: "Big Bro", fromVersion: 1, toVersion: 2, outcome: "reworking" as const };
  const rules = [{ rule: "Put the ask in the first line.", lesson: "ordering", earned: false }];

  it("turns a note into the next rule written and whether the next draft got through", () => {
    const arrived = { at: "2026-12-16T13:00:00.000Z", kind: "arrived" as const, id: "s1", project: "approval-desk", lineId: "l2", version: 2 };
    const [proof] = notesProofOf("big-bro", [note], [sent, arrived], lessons, rules);
    expect(proof).toEqual({ date: "2026-12-16", project: "approval-desk", title: "Reply to Dana", stamp: "edit", note: "Lead with the ask.", rule: { rule: "Put the ask in the first line.", lesson: "ordering", date: "2026-12-18", earned: false }, next: "followed", version: 2 });
  });

  it("says when the next draft was sent back too, is still coming, or never went", () => {
    const again = { ...sent, id: "s2", at: "2026-12-17T12:00:00.000Z", fromVersion: 2, toVersion: 3 };
    expect(notesProofOf("big-bro", [note], [sent, again], [], [])[0]).toMatchObject({ next: "sent back again", rule: null });
    expect(notesProofOf("big-bro", [note], [sent], [], [])[0].next).toBe("waiting");
    expect(notesProofOf("big-bro", [note], [{ ...sent, outcome: "not sent" }], [], [])[0].next).toBe("not sent");
    expect(notesProofOf("big-bro", [note], [], [], [])[0].next).toBe("unknown");
  });

  it("reads a member's proof from their folder and the send-back record", () => {
    const data = mkdtempSync(join(tmpdir(), "learning-proof-"));
    try {
      const school = join(data, "crew-school");
      mkdirSync(join(school, "big-bro"), { recursive: true });
      writeFileSync(join(school, "big-bro", "checks.jsonl"), `${JSON.stringify(run("2026-12-15T12:00:00Z", [true, false]))}\n`);
      writeFileSync(join(school, "big-bro", "feedback.jsonl"), `${JSON.stringify(note)}\n`);
      writeFileSync(join(school, "big-bro", "candidates.md"), "- Put the ask in the first line. (lesson: ordering)\n");
      writeFileSync(join(data, "send-backs.jsonl"), `${JSON.stringify(sent)}\n`);
      const proof = memberProofOf(school, "big-bro", lessons);
      expect(proof.latest).toMatchObject({ passed: 1, total: 2 });
      expect(proof.notes[0]).toMatchObject({ next: "waiting", rule: { rule: "Put the ask in the first line.", earned: false } });
      expect(phoneLearningOf(school, () => [{ agent: "big-bro", entries: lessons, files: [] }]).crew[0].proof.runs).toHaveLength(1);
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
  });
});

describe("the proof in words", () => {
  const runs = [{ date: "2026-12-15", passed: 1, total: 3 }, { date: "2026-12-22", passed: 3, total: 3 }];
  const latest = { date: "2026-12-22", passed: 3, total: 3, tasks: [] };

  it("says empty, first, up, down or same", () => {
    expect(changeWordsOf({ runs: [], latest: null, change: null })).toBe("No check yet");
    expect(changeWordsOf({ runs: runs.slice(0, 1), latest: { ...latest, date: "2026-12-15" }, change: null })).toMatch(/^First check, /);
    expect(changeWordsOf({ runs, latest, change: 2 })).toMatch(/^Up 2 since /);
    expect(changeWordsOf({ runs, latest, change: -1 })).toMatch(/^Down 1 since /);
    expect(changeWordsOf({ runs, latest, change: 0 })).toMatch(/^Same as /);
  });
});
