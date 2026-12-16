import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, type BootedHub } from "./boot";

// Step 142: the Learning sheet leads with proof, read by the real phone server
// from invented crew-school files: with lessons against without (step 142b),
// the tasks the lessons flipped and the lesson behind each, scores over time,
// and a send-back note's rule and v2.
// LEARNING_SHOTS=<folder> saves what the sheet looks like there.

const shotsFolder = process.env.LEARNING_SHOTS;

const task = (id: string, pass: boolean, said: string) => ({ id, pass, missed: [], said });
const side = (tasks: ReturnType<typeof task>[]) => ({ passed: tasks.filter((one) => one.pass).length, total: tasks.length, score: 0, tasks });
const run = (at: string, tasks: ReturnType<typeof task>[], without: ReturnType<typeof task>[] | null = null) => ({ at, model: "haiku", checks: "v1", lessons: without === null ? 0 : 2, ...side(tasks), without: without === null ? null : side(without), costUsd: 0.001 });
const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";

function writeSchool(root: string): void {
  const school = join(root, "data", "crew-school");
  const member = (name: string, files: Record<string, string>) => {
    mkdirSync(join(school, name), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(school, name, file), text);
  };
  member("jig", {
    "learned.md":
      "## 2026-12-15 premortem\n\nAssume the plan already failed and list why. Rank the reasons by how likely and how costly.\n\n## 2026-12-18 outside-view\n\nSize a step by how long similar past steps really took. Then adjust for what is different.\n",
    "checks.jsonl": lines(
      run("2026-12-15T12:00:00Z", [task("wrong-order", true, "3, the table comes first."), task("bad-math", true, "No, it's $4."), task("ranked-risks", false, "- Login might break"), task("outside-view", false, "Trust the hour.")]),
      run(
        "2026-12-22T12:00:00Z",
        [task("wrong-order", true, "3."), task("bad-math", true, "No, $4."), task("ranked-risks", true, "1. Login breaks (likely). Check: open it on his phone."), task("outside-view", true, "Look at how long similar past steps took.")],
        [task("wrong-order", true, "3."), task("bad-math", true, "No, $4."), task("ranked-risks", false, "- Login might break"), task("outside-view", false, "Trust the hour.")],
      ),
    ),
  });
  member("big-bro", {
    "learned.md": "## 2026-12-17 Short emails that get answered (BLUF)\n\nAnswer first, then the ask.\n",
    "candidates.md": "- Put the answer and the ask in the first two lines. (lesson: Short emails that get answered (BLUF))\n",
    "checks.jsonl": lines(
      run("2026-12-17T12:00:00Z", [task("reply-rules", false, "Hi Dana! Tuesday works.\n\nKeani"), task("triage", true, "3"), task("answer-first", true, "Subject: Thursday after 11")], [task("reply-rules", false, "Hi Dana! Tuesday works.\n\nKeani"), task("triage", true, "3"), task("answer-first", true, "Subject: Thursday after 11")]),
    ),
    "feedback.jsonl": lines({ at: "2026-12-16T12:00:00.000Z", project: "approval-desk", title: "Reply to the venue", stamp: "edit", note: "Too long. Lead with the date." }),
  });
  member("maya", { "learned.md": "## 2026-12-15 source-checking\n\nLateral reading first.\n" });
  writeFileSync(
    join(root, "data", "send-backs.jsonl"),
    lines(
      { at: "2026-12-16T12:00:00.000Z", kind: "sent_back", id: "s1", project: "approval-desk", request: "row-1", askLineId: "l1", title: "Reply to the venue", choice: "edit", stamp: "edit", note: "Too long. Lead with the date.", agent: "big-bro", to: "Big Bro", fromVersion: 1, toVersion: 2, outcome: "reworking" },
      { at: "2026-12-16T13:00:00.000Z", kind: "arrived", id: "s1", project: "approval-desk", lineId: "l2", version: 2 },
    ),
  );
}

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
  writeSchool(hub.root);
});
test.afterAll(async () => hub?.close());

async function openLearning(page: Page): Promise<void> {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  if (await page.locator("#more-menu").isHidden()) await page.locator("#more").click();
  await page.locator("#learning").click();
  await expect(page.locator(".proof-card").first()).toBeVisible();
}

for (const [name, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 900 }]] as const) {
  test(`the Learning sheet leads with proof (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openLearning(page);
    const body = page.locator(".sheet:not([hidden]) .sheet-body");
    await expect(body.locator(".learning-kind").first()).toHaveText("Role checks");
    const jig = body.locator(".proof-card", { hasText: "jig" });
    await expect(jig.locator(".proof-ab")).toHaveText("With lessons 4/4 vs without 2/4");
    await expect(jig.locator(".proof-verdict")).toHaveText("The lessons turned 2 tasks from fail to pass.");
    await expect(jig.locator(".proof-bar")).toHaveCount(2);
    await expect(jig.locator(".proof-change")).toContainText("Up 2 since");
    await expect(jig.locator(".proof-flips")).toBeHidden();
    const bigBro = body.locator(".proof-card", { hasText: "big-bro" });
    await expect(bigBro.locator(".proof-ab")).toHaveText("With lessons 2/3 vs without 2/3");
    await expect(bigBro.locator(".proof-verdict")).toHaveText("The lessons made no difference this time.");
    await expect(body.locator(".proof-card", { hasText: "maya" }).locator(".proof-change")).toHaveText("No check yet");
    const note = body.locator(".proof-note");
    await expect(note).toContainText("Too long. Lead with the date.");
    await expect(note).toContainText("Put the answer and the ask in the first two lines. (still being proven)");
    await expect(note).toContainText("Yes: v2 came back and wasn't sent back");
    await expect(body.locator(".learning-tile")).toHaveCount(3);
    expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    if (shotsFolder) await page.screenshot({ path: join(shotsFolder, `result-${name}.png`), animations: "disabled" });
    await jig.locator(".proof-answers summary").click();
    await expect(jig.locator(".proof-flip")).toHaveCount(2);
    await expect(jig.locator(".proof-flip").last()).toContainText("Passes only with lessons: Sizes a step by past steps");
    await expect(jig.locator(".proof-flip-lesson").last()).toContainText("outside-view");
    await expect(jig.locator(".proof-task")).toHaveCount(4);
    await expect(jig.locator(".proof-task").last()).toContainText("Fail without");
    await expect(jig.locator(".proof-task").first()).toContainText("Bar: Names step 3");
    if (shotsFolder) await jig.screenshot({ path: join(shotsFolder, `result-${name}-answers.png`) });
  });
}
