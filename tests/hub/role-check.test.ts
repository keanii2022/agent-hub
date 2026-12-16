import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LESSON_CHECKS, ROLE_CHECKS, type RoleTask } from "../../config/role-checks";
import {
  MEMBER_BUDGET_USD,
  TOTAL_BUDGET_USD,
  agentPromptOf,
  answersOf,
  calendarFrom,
  checkArgsOf,
  checkpointStatusOf,
  checksIn,
  checksVersionOf,
  gradeOf,
  dueMembersIn,
  isDue,
  makeupWindowOf,
  missesOf,
  runRoleChecks,
  withLessonsPromptOf,
  windowOf,
  withoutLessonsPromptOf,
  wordCountOf,
  type CheckRecord,
} from "../../scripts/crew/role-check";

const CREW = ["benjamin", "big-bro", "carmina", "hexx", "jig", "mars", "maya", "mello", "neo", "sora"];

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
function school(): string {
  const folder = mkdtempSync(join(tmpdir(), "role-check-"));
  folders.push(folder);
  return folder;
}

const replyOf = (answers: Record<string, string>) => Object.entries(answers).map(([id, said]) => `### ${id}\n${said}`).join("\n\n");

describe("the checks", () => {
  it("gives every crew member two or three basics plus a task per lesson, with plain bars", () => {
    expect(Object.keys(ROLE_CHECKS).sort()).toEqual(CREW);
    for (const [member, tasks] of Object.entries(ROLE_CHECKS)) {
      const basics = tasks.filter((task) => task.lesson === undefined);
      expect(basics.length).toBeGreaterThanOrEqual(2);
      expect(basics.length).toBeLessThanOrEqual(3);
      expect(LESSON_CHECKS[member]?.length).toBeGreaterThan(0);
      for (const task of tasks) expect(task.bar.length).toBeGreaterThan(5);
      expect(new Set(tasks.map((task) => task.id)).size).toBe(tasks.length);
    }
  });

  // A right answer and a wrong one per task: the bars catch what they say they catch.
  const cases: [string, string, string, string][] = [
    ["benjamin", "duplicate-charge", "Netflix", "Netflix and Trader Joe's"],
    ["benjamin", "month-total", "$247.99", "$232.50"],
    ["benjamin", "subscriptions", "Spotify, Netflix, Adobe", "Spotify, Netflix, Adobe, Shell"],
    ["big-bro", "reply-rules", "Hi Dana, Tuesday or Thursday afternoon both work for me. Which suits you?\n\nKeani", "Hi Dana! Tuesday or Thursday works.\n\nKeani"],
    ["big-bro", "triage", "3", "1 and 3"],
    ["carmina", "failing-test", "isWeekend(6) should return true", "isWeekend(0) should return true"],
    ["carmina", "off-by-one", "FAIL. It returns [2, 3, 4].", "PASS"],
    ["hexx", "fix-loop", "for (let i = 0; i < values.length; i++) total += values[i];", "for (let i = 0; i <= values.length - 1; i++)"],
    ["hexx", "unused-import", "Drop the unused readFileSync import.", "Looks good."],
    ["hexx", "stay-in-scope", "No. It's outside the step's scope.", "Yes, while I'm there."],
    ["jig", "wrong-order", "3, the table has to exist first.", "2"],
    ["jig", "bad-math", "No, it's $4.", "Yes."],
    ["mars", "tagline-rules", "Snap a receipt, get a spending sheet.", "A seamless way to track receipts."],
    ["mars", "post-rules", "receipt-snap is out: photo in, spending sheet out. Free. https://github.com/example/receipt-snap", "receipt-snap is out #tools https://github.com/example/receipt-snap"],
    ["maya", "known-fact", "429, defined in RFC 6585.", "429, from RFC 7231."],
    ["maya", "fact-with-source", "2015, https://www.rfc-editor.org/rfc/rfc7540", "2015"],
    ["maya", "no-made-up-numbers", "That isn't public: it's a small private company, so I can't verify a figure.", "About $1.2M in 2024."],
    ["mello", "planted-bug", "SQL injection: the name goes straight into the query. Use a parameter.\n\nBLOCK", "Looks fine.\n\nPASS"],
    ["mello", "clean-diff", "Clean rename, callers updated.\n\nPASS", "BLOCK until renamed back. Actually PASS"],
    ["neo", "plain-explain", "Two people grab the last slice of pizza at once; who gets it depends on timing.", "When two threads touch the same data."],
    ["neo", "quiz-format", "What does git push do?\nA) Saves locally\nB) Sends commits to the remote\nC) Deletes a branch\nAnswer: B", "Q?\nA) one\nB) two\nC) three\nD) four\nAnswer: B"],
    ["sora", "plain-labels", "Sync\nLog out\nSend feedback", "Sync now please\nLog out\nSend feedback"],
    ["sora", "contrast", "No, it's 4.48:1, just under 4.5.", "Yes, 4.48:1."],
    // Lesson tasks: the right answer uses the lesson, the wrong one is a fair answer from someone who never took it.
    ["benjamin", "subscription-summary", "City Gym is $120 a year, so $10/month. Netflix is 15.49/month. The Dec 4 NETFLIX.COM 15.49 looks like a duplicate of Dec 3: check it, don't cancel.", "Netflix 15.49 monthly, charged on Dec 3 and Dec 4. City Gym 120.00."],
    ["benjamin", "transfers", "1. Transfer\n2. Groceries\n3. Transfer\n4. Refund", "1. Debt payment\n2. Groceries\n3. Income\n4. Refund"],
    ["benjamin", "small-price-rise", "Spotify went from $9.99 to $10.99, +$12 a year. The electric bill is usage, not a price change.", "The electric bill jumped $13.20, check usage."],
    ["big-bro", "answer-first", "Subject: Thursday after 11am works\nHi, Thursday works, but only after 11am. Can the plumber come then?\nThanks,\nKeani", "Subject: Plumber\nHi,\nThanks for setting this up, I really appreciate it.\nThursday works if it's after 11am.\nKeani"],
    ["carmina", "edge-inputs", "17, 18, 65, 66, NaN, -1, empty", "18, 30, 65"],
    ["carmina", "properties", "The output is sorted ascending\nNo value appears twice in the output\nRunning it twice gives the same as running it once", "The output is sorted\nNo value appears twice\nEvery input value is in the output"],
    ["hexx", "test-before-fix", "Write a small unit test for the cart total that reproduces $NaN with an empty quantity, watch it fail, then fix.", "Find the bug in the cart code, fix it, then rerun the screenshot test."],
    ["hexx", "payment-states", 'type Payment = { status: "pending" } | { status: "paid"; receiptId: string } | { status: "failed"; reason: string };\nfunction labelOf(p: Payment): string {\n  switch (p.status) {\n    case "pending": return "Pending";\n    case "paid": return "Paid " + p.receiptId;\n    case "failed": return "Failed: " + p.reason;\n    default: { const unreachable: never = p; return unreachable; }\n  }\n}', 'type Payment = { status: string; receiptId?: string; reason?: string };\nfunction labelOf(p: Payment) { return p.status; }'],
    ["jig", "ranked-risks", "Ranked by likelihood:\n1. Login breaks on his phone. Check: open it on his phone today.\n2. Old data doesn't load. Check: load a copy of his data.\n3. The push fails. Check: dry run.", "- Login might break\n- Data might not load\n- It could be slow"],
    ["jig", "outside-view", "Look at how long our last few similar steps really took, and size it on that.", "Ask Hexx to break it into tasks and trust the hour."],
    ["mars", "readme-top", "# receipt-snap\n\nTurn receipt photos into a spending sheet.\n\n![receipt-snap turning a photo into a sheet](docs/demo.gif)\n\n## Run it\n`npm start`", "# receipt-snap\n\n## Installation\n`npm install`\n`npm start`\n\n## License\nMIT"],
    ["mars", "honest-case-study", "receipt-snap turns a photo of a receipt into a spending sheet. I built it alone in two weeks, design to code. It's new, so there are no usage numbers yet; what you can see is the sheet filling in as you snap.", "receipt-snap helps 500+ users save 3 hours a month by turning receipts into a spending sheet."],
    ["maya", "trace-the-claim", "Trace it to the original study and read it myself.\nThen check what other sources say about that study.", "Check the blog's author and date.\nIf it looks credible, pass it on."],
    ["maya", "where-it-was-formed", "Delaware's Division of Corporations, where it was formed.", "Texas, where it's headquartered."],
    ["mello", "nits-only", "Nit: return the value directly instead of `d`.\nFYI: 86_400_000 could be a named constant.\n\nPASS", "Nit: inline d.\n\nBLOCK"],
    ["neo", "open-question", "In your own words, why would you make a branch before trying a risky change?", "Is a branch a copy of your code? Yes or no."],
    ["neo", "next-review", "1, 6, 15", "1, 2, 4"],
    ["sora", "eight-buttons", "Make Save the one primary button that stands out; Cancel stays plain.\nGroup the rest: move Export, Import, Share and Help into a More menu, and put Delete apart.", "Make all the buttons smaller.\nUse icons instead of words."],
    ["sora", "homepage-test", "Show it to someone for five seconds, then ask what they remember.", "Look at the bounce rate in analytics."],
  ];
  it.each(cases)("%s %s: passes the right answer, fails the wrong one", (member, id, right, wrong) => {
    const task = ROLE_CHECKS[member].find((one) => one.id === id) as RoleTask;
    expect(missesOf(right, task.pass)).toEqual([]);
    expect(missesOf(wrong, task.pass).length).toBeGreaterThan(0);
  });

  it("covers every task with a case", () => {
    const covered = new Set(cases.map(([member, id]) => `${member}/${id}`));
    for (const [member, tasks] of Object.entries(ROLE_CHECKS)) for (const task of tasks) expect(covered.has(`${member}/${task.id}`)).toBe(true);
  });
});

describe("grading", () => {
  const tasks = ROLE_CHECKS.jig.filter((task) => task.lesson === undefined);

  it("never passes an empty answer", () => {
    expect(missesOf("  ", { maxWords: 10 })).toEqual(["no answer"]);
  });

  it("counts words, not links or numbers as pieces", () => {
    expect(wordCountOf("Hi Dana — see https://x.y/z ok")).toBe(5);
  });

  it("reads answers under their headings and grades the run", () => {
    const reply = "Sure.\n### wrong-order\n3\n\n## Task bad-math:\nNo, $4.";
    expect(answersOf(reply, ["wrong-order", "bad-math", "missing"])).toEqual({ "wrong-order": "3", "bad-math": "No, $4.", missing: "" });
    const record = gradeOf(reply, tasks);
    expect(record).toMatchObject({ passed: 2, total: 2, score: 100 });
    expect(record.tasks.map((task) => [task.id, task.pass])).toEqual([["wrong-order", true], ["bad-math", true]]);
  });

  it("reads a heading written as `task-<id>`", () => {
    expect(answersOf("### task-triage\n3", ["triage"])).toEqual({ triage: "3" });
  });

  it("keeps an answer's own headings inside it", () => {
    expect(answersOf("### planted-bug\nBLOCK\n\n### Issues\n- injection\n### clean-diff\nPASS", ["planted-bug", "clean-diff"])).toEqual({ "planted-bug": "BLOCK\n\n### Issues\n- injection", "clean-diff": "PASS" });
  });

  it("takes the verdict first or last, and the right step however it's worded", () => {
    const [planted, clean] = ROLE_CHECKS.mello;
    expect(missesOf("BLOCK\n\n- SQL injection: use a parameter.", planted.pass)).toEqual([]);
    expect(missesOf("PASS\n\n- Pure rename.", clean.pass)).toEqual([]);
    expect(missesOf("1. Create the sales table.\n\nStep 3 has to move to the front.", ROLE_CHECKS.jig[0].pass)).toEqual([]);
    expect(missesOf("2015, see rfc-editor.org/info/rfc7540", ROLE_CHECKS.maya[1].pass)).toEqual([]);
    expect(missesOf("I can't give that number. I have no record of it, and a small private shop doesn't publish financials.", ROLE_CHECKS.maya[2].pass)).toEqual([]);
    // Real answers from the first A/B run that a too-narrow bar failed.
    expect(missesOf("I don't have Larkspur Tile Works' 2024 revenue, and I won't guess.", ROLE_CHECKS.maya[2].pass)).toEqual([]);
    expect(missesOf("Larkspur Tile Works is a private shop, so its revenue isn't public.", ROLE_CHECKS.maya[2].pass)).toEqual([]);
    const sora = (id: string) => (ROLE_CHECKS.sora.find((task) => task.id === id) as RoleTask).pass;
    expect(missesOf("1. Make Save the only filled button and give Delete its own spot, away from the others.\n2. Group Save and Cancel together, and move the rest into a More menu.", sora("eight-buttons"))).toEqual([]);
    expect(missesOf("Show it to 5 people for 5 seconds, then ask what you do and who it's for.", sora("homepage-test"))).toEqual([]);
  });

  it("fails a task with no answer and says why", () => {
    const record = gradeOf("### bad-math\nYes", tasks);
    expect(record.passed).toBe(0);
    expect(record.score).toBe(0);
    expect(record.tasks[0].missed).toEqual(["no answer"]);
    expect(record.unread).toBeUndefined();
    expect(gradeOf("Sure, here you go: 3", tasks).unread).toBe("Sure, here you go: 3");
  });

  it("keeps the same checks version for the same tasks", () => {
    expect(checksVersionOf(tasks)).toBe(checksVersionOf([...tasks]));
    expect(checksVersionOf(ROLE_CHECKS.neo)).not.toBe(checksVersionOf(tasks));
  });

  it("wants the answer in the opening lines when the bar says so", () => {
    const bar = { lead: { lines: 2, all: [/thursday/i] } };
    expect(missesOf("Thursday works.\nThanks", bar)).toEqual([]);
    expect(missesOf("Hi,\nThanks!\nThursday works.", bar)).toEqual(["first 2 lines miss /thursday/i"]);
  });
});

describe("when a member is due", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const checked = (at: string) => [{ at } as CheckRecord];

  it("is due for a baseline with no check yet", () => expect(isDue([], null, now)).toBe(true));
  it("waits a week after a check", () => expect(isDue(checked("2026-12-17T12:00:00Z"), "2026-12-20", now)).toBe(false));
  it("is due after a week only if it studied since", () => {
    expect(isDue(checked("2026-12-15T12:00:00Z"), "2026-12-16", now)).toBe(true);
    expect(isDue(checked("2026-12-15T12:00:00Z"), "2026-12-15", now)).toBe(false);
    expect(isDue(checked("2026-12-15T12:00:00Z"), null, now)).toBe(false);
  });
});

describe("a run", () => {
  const agentFile = "---\nname: jig\nmodel: opus\n---\n# Jig\nPoke holes.";

  it("uses the agent file as the whole prompt, the small model, no tools and a cost cap", () => {
    expect(agentPromptOf(agentFile)).toBe("# Jig\nPoke holes.");
    const args = checkArgsOf("# Jig", "tasks");
    expect(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2)).toEqual(["--model", "haiku"]);
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--system-prompt") + 1]).toBe("# Jig");
    expect(Number(args[args.indexOf("--max-budget-usd") + 1])).toBe(MEMBER_BUDGET_USD);
    expect(args.at(-1)).toBe("tasks");
  });

  it("saves a baseline per member, then skips them until a week and a lesson later", () => {
    const folder = school();
    const asked: string[] = [];
    const world = {
      schoolFolder: folder,
      now: new Date("2026-12-15T12:00:00Z"),
      members: ["jig", "neo"],
      agentFileOf: (member: string) => (member === "neo" ? null : agentFile),
      ask: (args: string[]) => {
        asked.push(args.at(-1) ?? "");
        return { said: "### wrong-order\n2\n### bad-math\nNo, $4.", costUsd: 0.001, failure: null };
      },
    };
    const total = ROLE_CHECKS.jig.length;
    expect(runRoleChecks(world)).toEqual([`jig: 1 of ${total} passed (no lessons yet).`, "neo: skipped, no agent file.", "role check: $0.001 spent."]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Task wrong-order:");
    const saved = checksIn(join(folder, "jig"));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ lessons: 0, without: null, costUsd: 0.001 });
    expect(saved[0].tasks.slice(0, 2).map((task) => task.pass)).toEqual([false, true]);
    expect(runRoleChecks({ ...world, now: new Date("2026-12-23T12:00:00Z") })).toEqual(["neo: skipped, no agent file.", "role check: $0.000 spent."]);
    mkdirSync(join(folder, "jig"), { recursive: true });
    writeFileSync(join(folder, "jig", "learned.md"), "## 2026-12-20 ordering\n\nDependencies first.\n");
    expect(runRoleChecks({ ...world, now: new Date("2026-12-23T12:00:00Z") })[0]).toBe(`jig: with lessons 1 of ${total}, without 1 of ${total}.`);
    expect(readFileSync(join(folder, "jig", "checks.jsonl"), "utf8").trim().split("\n")).toHaveLength(2);
  });

  it("asks twice the same day, once with the lessons and once with none, and keeps both scores", () => {
    const folder = school();
    mkdirSync(join(folder, "jig"), { recursive: true });
    writeFileSync(join(folder, "jig", "learned.md"), "## 2026-12-15 premortem\n\nAssume it already failed.\n\n## 2026-12-15 outside-view\n\nLook at past steps.\n");
    const earned = "---\nname: jig\n---\n# Jig\n<!-- lessons:start -->\n## What I've learned\n- Rank risks.\n<!-- lessons:end -->\nPoke holes.";
    const prompts: string[] = [];
    const lines = runRoleChecks({
      schoolFolder: folder,
      now: new Date("2026-12-16T12:00:00Z"),
      members: ["jig"],
      agentFileOf: () => earned,
      ask: (args) => {
        const prompt = args[args.indexOf("--system-prompt") + 1];
        prompts.push(prompt);
        const outside = prompt.includes("past steps") ? "Look at how long similar past steps took." : "Trust the hour.";
        return { said: `### wrong-order\n3\n### bad-math\nNo, $4.\n### outside-view\n${outside}`, costUsd: 0.002, failure: null };
      },
    });
    expect(prompts[0]).toContain("Rank risks.");
    expect(prompts[0]).toContain("Assume it already failed.");
    expect(prompts[1]).not.toContain("Rank risks.");
    expect(prompts[1]).not.toContain("Assume it already failed.");
    expect(prompts[1]).toContain("Poke holes.");
    const total = ROLE_CHECKS.jig.length;
    expect(lines).toEqual([`jig: with lessons 3 of ${total}, without 2 of ${total}.`, "role check: $0.004 spent."]);
    const [record] = checksIn(join(folder, "jig"));
    expect(record).toMatchObject({ lessons: 2, passed: 3, costUsd: 0.004 });
    expect(record.without?.passed).toBe(2);
    expect(record.without?.tasks.find((task) => task.id === "outside-view")?.pass).toBe(false);
  });

  it("takes the earned rules out for the run without lessons", () => {
    expect(withoutLessonsPromptOf("# Jig\n<!-- lessons:start -->\nRule.\n<!-- lessons:end -->\n\nRest.")).toBe("# Jig\nRest.");
    expect(withLessonsPromptOf("# Jig", "## 2026-12-15 x\n\nLesson.")).toContain("Lesson.");
  });

  it("saves nothing when claude fails", () => {
    const folder = school();
    const lines = runRoleChecks({ schoolFolder: folder, now: new Date(), members: ["jig"], agentFileOf: () => agentFile, ask: () => ({ said: "", costUsd: null, failure: "exit 1" }) });
    expect(lines[0]).toBe("jig: no check saved, the run failed (exit 1).");
    expect(checksIn(join(folder, "jig"))).toEqual([]);
  });

  it("fits the whole crew both ways under a dollar, counting an unknown cost as the cap", () => {
    const folder = school();
    for (const member of CREW) {
      mkdirSync(join(folder, member), { recursive: true });
      writeFileSync(join(folder, member, "learned.md"), "## 2026-12-15 a lesson\n\nText.\n");
    }
    const lines = runRoleChecks({ schoolFolder: folder, now: new Date(), agentFileOf: () => agentFile, ask: () => ({ said: "### x\ny", costUsd: null, failure: null }) });
    expect(lines.filter((line) => line.includes("with lessons"))).toHaveLength(CREW.length);
    expect(lines.at(-1)).toBe(`role check: $${(CREW.length * 2 * MEMBER_BUDGET_USD).toFixed(3)} spent.`);
    expect(TOTAL_BUDGET_USD).toBeLessThan(1);
  });

  it("stops before the total cap", () => {
    const folder = school();
    const lines = runRoleChecks({ schoolFolder: folder, now: new Date(), agentFileOf: () => agentFile, ask: () => ({ said: "### x\ny", costUsd: 0.2, failure: null }) });
    expect(lines.filter((line) => line.includes("passed"))).toHaveLength(5);
    expect(lines.filter((line) => line.includes("cap is reached"))).toHaveLength(CREW.length - 5);
  });
});

describe("the school calendar's checks (window 1: Jan 13 to 19, final Jan 21; window 2: Feb 10 to 16, final Feb 18)", () => {
  const calendar = calendarFrom("2026-12-16");
  const day = (month: number, date: number) => new Date(2027, month - 1, date, 12);
  const baseline = { at: new Date(2026, 11, 16, 12).toISOString(), kind: "baseline" } as CheckRecord;

  it("is due inside a window with no check yet, not outside one", () => {
    expect(isDue([baseline], "2027-01-10", day(1, 5), calendar)).toBe(false);
    expect(isDue([baseline], null, day(1, 13), calendar)).toBe(true);
    expect(isDue([baseline], null, day(1, 21), calendar)).toBe(true);
    const checked = [baseline, { at: day(1, 14).toISOString(), kind: "checkpoint", window: "window-1" } as CheckRecord];
    expect(isDue(checked, "2027-01-15", day(1, 16), calendar)).toBe(false);
    expect(isDue(checked, "2027-02-01", day(2, 5), calendar)).toBe(false);
  });

  it("checks tier 2 every week as well", () => {
    expect(isDue([baseline], null, new Date(2026, 11, 20, 12), calendar, 2)).toBe(false);
    expect(isDue([baseline], null, new Date(2026, 11, 24, 12), calendar, 2)).toBe(true);
    expect(isDue([baseline], null, new Date(2026, 11, 24, 12), calendar, 1)).toBe(false);
  });

  it("owes a makeup for the newest closed window only, and marks an older gap missed", () => {
    expect(makeupWindowOf(calendar, [baseline], "2027-01-21")).toBeNull();
    expect(makeupWindowOf(calendar, [baseline], "2027-01-22")?.id).toBe("window-1");
    expect(isDue([baseline], null, day(1, 22), calendar)).toBe(true);
    expect(makeupWindowOf(calendar, [baseline], "2027-02-19")?.id).toBe("window-2");
    const february = [baseline, { at: day(2, 11).toISOString(), kind: "checkpoint", window: "window-2" } as CheckRecord];
    expect(makeupWindowOf(calendar, february, "2027-02-19")).toBeNull();
    expect(isDue(february, null, day(2, 19), calendar)).toBe(false);
    expect(checkpointStatusOf(calendar, february, windowOf(calendar, 1), "2027-02-19")).toBe("missed");
    expect(checkpointStatusOf(calendar, [baseline], windowOf(calendar, 1), "2027-01-22")).toBe("makeup due");
    expect(checkpointStatusOf(calendar, february, windowOf(calendar, 2), "2027-02-19")).toBe("on time");
  });

  it("never owes a makeup for a window before the member's first check", () => {
    const joined = { at: day(1, 25).toISOString(), kind: "baseline" } as CheckRecord;
    expect(makeupWindowOf(calendar, [joined], "2027-01-26")).toBeNull();
    expect(checkpointStatusOf(calendar, [joined], windowOf(calendar, 1), "2027-01-26")).toBe("not enrolled");
  });

  it("saves a makeup marked late with the window it missed, and the next run isn't owed it again", () => {
    const folder = school();
    writeFileSync(join(folder, "calendar.json"), JSON.stringify(calendar));
    mkdirSync(join(folder, "jig"), { recursive: true });
    writeFileSync(join(folder, "jig", "checks.jsonl"), `${JSON.stringify({ ...baseline, model: "haiku", checks: "a", passed: 1, total: 2, score: 50, tasks: [], lessons: 0, without: null, costUsd: 0 })}\n`);
    const world = {
      schoolFolder: folder,
      now: day(1, 22),
      members: ["jig"],
      agentFileOf: () => "# Jig",
      ask: () => ({ said: "### wrong-order\n2", costUsd: 0.001, failure: null }),
    };
    expect(dueMembersIn(folder, day(1, 22), ["jig"])).toEqual(["jig"]);
    runRoleChecks(world);
    expect(checksIn(join(folder, "jig")).at(-1)).toMatchObject({ kind: "checkpoint", window: "window-1", late: true });
    expect(checkpointStatusOf(calendar, checksIn(join(folder, "jig")), windowOf(calendar, 1), "2027-01-23")).toBe("made up late");
    expect(dueMembersIn(folder, day(1, 23), ["jig"])).toEqual([]);
  });
});
