import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, type BootedHub } from "./boot";

// Step 142: the Learning sheet leads with proof, read by the real phone server
// from invented crew-school files: scores over time, the check that flipped
// with the lesson logged just before, and a send-back note's rule and v2.
// LEARNING_SHOTS=<folder> saves what the sheet looks like there.

const shotsFolder = process.env.LEARNING_SHOTS;

const task = (id: string, pass: boolean, said: string) => ({ id, pass, missed: [], said });
const run = (at: string, tasks: ReturnType<typeof task>[]) => ({ at, model: "haiku", checks: "v1", passed: tasks.filter((one) => one.pass).length, total: tasks.length, score: 0, tasks, costUsd: 0.001 });
const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";

function writeSchool(root: string): void {
  const school = join(root, "data", "crew-school");
  const member = (name: string, files: Record<string, string>) => {
    mkdirSync(join(school, name), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(school, name, file), text);
  };
  member("jig", {
    "learned.md": "## 2026-12-18 dependency-order\n\nTitle: What goes first\n\nBuild what others read from before what reads it.\n\nHelps the operation: plans stop failing on step one.\n",
    "checks.jsonl": lines(
      run("2026-12-15T12:00:00Z", [task("wrong-order", false, "2. Ship the page."), task("bad-math", true, "No, it's $4.")]),
      run("2026-12-22T12:00:00Z", [task("wrong-order", true, "3, the table comes first."), task("bad-math", true, "No, $4.")]),
    ),
  });
  member("big-bro", {
    "learned.md": "## 2026-12-17 Short emails that get answered (BLUF)\n\nAnswer first, then the ask.\n",
    "candidates.md": "- Put the answer and the ask in the first two lines. (lesson: Short emails that get answered (BLUF))\n",
    "checks.jsonl": lines(run("2026-12-15T12:00:00Z", [task("reply-rules", false, "Hi Dana! Tuesday works.\n\nKeani"), task("triage", true, "3")])),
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
    await expect(jig.locator(".proof-score")).toHaveText("2/2");
    await expect(jig.locator(".proof-bar")).toHaveCount(2);
    await expect(jig.locator(".proof-change")).toContainText("Up 1 since");
    await expect(jig.locator(".proof-flip")).toContainText("Now passes: Finds the step that must go first");
    await expect(jig.locator(".proof-flip-lesson")).toContainText("dependency-order");
    await expect(body.locator(".proof-card", { hasText: "big-bro" }).locator(".proof-change")).toContainText("First check");
    await expect(body.locator(".proof-card", { hasText: "maya" }).locator(".proof-change")).toHaveText("No check yet");
    const note = body.locator(".proof-note");
    await expect(note).toContainText("Too long. Lead with the date.");
    await expect(note).toContainText("Put the answer and the ask in the first two lines. (still being proven)");
    await expect(note).toContainText("Yes: v2 came back and wasn't sent back");
    await expect(body.locator(".learning-tile")).toHaveCount(3);
    expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    if (shotsFolder) await page.screenshot({ path: join(shotsFolder, `result-${name}.png`), animations: "disabled" });
    await jig.locator(".proof-answers summary").click();
    await expect(jig.locator(".proof-task")).toHaveCount(2);
    await expect(jig.locator(".proof-task").first()).toContainText("Bar: Names step 3");
    if (shotsFolder) await jig.screenshot({ path: join(shotsFolder, `result-${name}-answers.png`) });
  });
}
