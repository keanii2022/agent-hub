import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { PAGE, settle, tapWhereItStands, watchProblems } from "./stage-kit";

// The classroom (step 168): tap it, run a blind test, pick, see which was trained, and the score moves.
// Runs go to the test hub's fake claude ("You said: …"): no real run or Blender ever starts.

let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter", "money-crew", "content-pipeline"]);
});
test.afterAll(async () => hub?.close());

test.use({ ...iPhone15 });

async function openStage(page: Page): Promise<string[]> {
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  const problems = watchProblems(page);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".classroom-tag")).toBeVisible();
  return problems;
}

const panel = (page: Page) => page.locator("#focus");

test("the classroom building opens its panel where it stands", async ({ page }) => {
  // Held still like the landing checks: with the gentle sway on, the names may never hold still long enough to aim at.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStage(page);
  await settle(page);
  expect((await tapWhereItStands(page, "Classroom")).opened).toBe("Classroom");
});

test("a tap right after closing the Hall opens the Classroom on the first try", async ({ page }) => {
  // Motion stays on: the slow ease back after a close is the very thing under test.
  const problems = await openStage(page);
  await page.locator(".hall-tag").click();
  await expect(page.locator("#focus-name")).toHaveText("Hall");
  await page.locator("#focus-close").click();
  // No waiting for the stage to ease back: the very next tap has to land.
  const name = await page.locator(".classroom-tag").boundingBox();
  if (name === null) throw new Error("the Classroom's name isn't on screen");
  await page.mouse.click(name.x + name.width / 2, name.y + name.height / 2);
  await expect(page.locator("#focus-name")).toHaveText("Classroom");
  await expect(page.locator("#focus")).toBeVisible();
  expect(problems).toEqual([]);
});

test("tap classroom, run a test, pick blind, then the reveal and the score", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = await openStage(page);
  const runs: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/class-tests/run")) runs.push(request.url());
  });
  await page.locator(".classroom-tag").click();
  await expect(page.locator("#focus-name")).toHaveText("Classroom");
  const hexxScore = panel(page).locator('.class-row[data-agent="hexx"] .class-count');
  await expect(hexxScore).toHaveText("trained 0 · blank 0 · both bad 0");
  // Nothing runs until Keani taps.
  expect(runs).toEqual([]);

  await panel(page).getByRole("button", { name: "Run Hexx's test" }).click();
  await expect(panel(page).locator(".class-question")).toHaveText("Did it get what I meant, not what I literally said?");
  const a = panel(page).locator('.class-side[data-side="a"]');
  const b = panel(page).locator('.class-side[data-side="b"]');
  await expect(a.locator(".class-words")).toContainText("the hall is also glitching out", { timeout: 30_000 });
  await expect(b.locator(".class-words")).toContainText("the hall is also glitching out");
  // Blind: no word of which is which before the pick.
  await expect(panel(page).locator(".class-pair")).not.toContainText(/trained|blank/);
  expect(runs).toHaveLength(1);

  await panel(page).getByRole("button", { name: "Pick A" }).click();
  await expect(a.locator(".class-was")).toHaveText(/^(trained|blank)$/);
  const was = (await a.locator(".class-was").textContent()) ?? "";
  await expect(b.locator(".class-was")).toHaveText(was === "trained" ? "blank" : "trained");
  await expect(panel(page).locator(".class-reveal")).toHaveText(was === "trained" ? "You picked A: the trained run won." : "You picked A: the blank copy won.");
  await expect(hexxScore).toHaveText(was === "trained" ? "trained 1 · blank 0 · both bad 0" : "trained 0 · blank 1 · both bad 0");
  // Judged, the next test can be run from the same panel.
  await expect(panel(page).getByRole("button", { name: "Run Hexx's test" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("tests made from Keani's chats show up, newest 3 per agent plus how many more", async ({ page }) => {
  const folder = join(hub.root, "data", "training", "tests", "sora");
  mkdirSync(folder, { recursive: true });
  for (const day of [10, 11, 12, 13]) {
    const id = `chat-note-${day}`;
    writeFileSync(join(folder, `${id}.json`), JSON.stringify({ id, agent: "sora", ask: `chat ask ${day}`, question: "Would you use it as-is?", output: "image", from: `Keani's chat 2026-12-${day}`, at: `2026-12-${day}T10:00:00Z` }));
  }
  const problems = await openStage(page);
  await page.locator(".classroom-tag").click();
  const soraTests = panel(page).locator('.class-test[data-agent="sora"] .class-ask');
  await expect(soraTests).toHaveText(["Sora: “chat ask 13”", "Sora: “chat ask 12”", "Sora: “chat ask 11”"]);
  await expect(panel(page).locator('.class-more[data-agent="sora"]')).toHaveText("2 more");
  await expect(panel(page).locator('.class-more[data-agent="hexx"]')).toHaveCount(0);
  expect(problems).toEqual([]);
});
