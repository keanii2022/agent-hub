import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ROLE_CHECKS, type RoleTask } from "../../config/role-checks";
import {
  MEMBER_BUDGET_USD,
  TOTAL_BUDGET_USD,
  agentPromptOf,
  answersOf,
  checkArgsOf,
  checksIn,
  gradeOf,
  isDue,
  missesOf,
  runRoleChecks,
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
  it("gives every crew member two or three tasks with plain bars", () => {
    expect(Object.keys(ROLE_CHECKS).sort()).toEqual(CREW);
    for (const tasks of Object.values(ROLE_CHECKS)) {
      expect(tasks.length).toBeGreaterThanOrEqual(2);
      expect(tasks.length).toBeLessThanOrEqual(3);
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
  const tasks = ROLE_CHECKS.jig;

  it("never passes an empty answer", () => {
    expect(missesOf("  ", { maxWords: 10 })).toEqual(["no answer"]);
  });

  it("counts words, not links or numbers as pieces", () => {
    expect(wordCountOf("Hi Dana — see https://x.y/z ok")).toBe(5);
  });

  it("reads answers under their headings and grades the run", () => {
    const reply = "Sure.\n### wrong-order\n3\n\n## Task bad-math:\nNo, $4.";
    expect(answersOf(reply, ["wrong-order", "bad-math", "missing"])).toEqual({ "wrong-order": "3", "bad-math": "No, $4.", missing: "" });
    const record = gradeOf(reply, tasks, new Date("2026-12-15T10:00:00Z"), "haiku", 0.002);
    expect(record).toMatchObject({ at: "2026-12-15T10:00:00.000Z", model: "haiku", passed: 2, total: 2, score: 100, costUsd: 0.002 });
    expect(record.tasks.map((task) => [task.id, task.pass])).toEqual([["wrong-order", true], ["bad-math", true]]);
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
  });

  it("fails a task with no answer and says why", () => {
    const record = gradeOf("### bad-math\nYes", tasks, new Date(), "haiku", null);
    expect(record.passed).toBe(0);
    expect(record.score).toBe(0);
    expect(record.tasks[0].missed).toEqual(["no answer"]);
  });

  it("keeps the same checks version for the same tasks", () => {
    const one = gradeOf("", tasks, new Date(), "haiku", null);
    const two = gradeOf("", tasks, new Date(), "haiku", null);
    expect(one.checks).toBe(two.checks);
    expect(gradeOf("", ROLE_CHECKS.neo, new Date(), "haiku", null).checks).not.toBe(one.checks);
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
    expect(runRoleChecks(world)).toEqual(["jig: 1 of 2 passed.", "neo: skipped, no agent file.", "role check: $0.001 spent."]);
    expect(asked[0]).toContain("Task wrong-order:");
    const saved = checksIn(join(folder, "jig"));
    expect(saved).toHaveLength(1);
    expect(saved[0].tasks.map((task) => task.pass)).toEqual([false, true]);
    expect(runRoleChecks({ ...world, now: new Date("2026-12-23T12:00:00Z") })).toEqual(["neo: skipped, no agent file.", "role check: $0.000 spent."]);
    mkdirSync(join(folder, "jig"), { recursive: true });
    writeFileSync(join(folder, "jig", "learned.md"), "## 2026-12-20 ordering\n\nDependencies first.\n");
    expect(runRoleChecks({ ...world, now: new Date("2026-12-23T12:00:00Z") })[0]).toBe("jig: 1 of 2 passed.");
    expect(readFileSync(join(folder, "jig", "checks.jsonl"), "utf8").trim().split("\n")).toHaveLength(2);
  });

  it("saves nothing when claude fails", () => {
    const folder = school();
    const lines = runRoleChecks({ schoolFolder: folder, now: new Date(), members: ["jig"], agentFileOf: () => agentFile, ask: () => ({ said: "", costUsd: null, failure: "exit 1" }) });
    expect(lines[0]).toBe("jig: no check saved, the run failed (exit 1).");
    expect(checksIn(join(folder, "jig"))).toEqual([]);
  });

  it("stops before the total cap, counting an unknown cost as the member's cap", () => {
    const folder = school();
    const lines = runRoleChecks({ schoolFolder: folder, now: new Date(), agentFileOf: () => agentFile, ask: () => ({ said: "### x\ny", costUsd: null, failure: null }) });
    const ran = Math.floor(TOTAL_BUDGET_USD / MEMBER_BUDGET_USD + 1e-9);
    expect(lines.filter((line) => line.includes("passed"))).toHaveLength(ran);
    expect(lines.filter((line) => line.includes("cap is reached"))).toHaveLength(CREW.length - ran);
  });
});
