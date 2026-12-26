import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, PHONE_PROJECT, type BootedHub } from "../break-phone/boot";
import { layoutProblems, PAGE, settle, watchProblems } from "./stage-kit";

// The Mac's Claude login runs out: the stage says so in one line until the next good run. The hub and its runs are
// real, only claude is the fake. STAGE_SHOTS=<folder> saves screenshots, drawn with the made bodies in OBJECT_GLBS=<folder>.

const { STAGE_SHOTS, OBJECT_GLBS } = process.env;
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());
test.describe.configure({ timeout: 120_000 });
const realDrawing = { args: ["--disable-blink-features=AutomationControlled", "--use-angle=metal", "--enable-gpu"] };
test.use({ ...iPhone15, launchOptions: STAGE_SHOTS ? realDrawing : {} });

const modelOf = (name: string) => (OBJECT_GLBS !== undefined && existsSync(join(OBJECT_GLBS, `${name}.glb`)) ? `/api/objects/${name}.glb` : null);

async function dressStage(page: Page): Promise<void> {
  if (OBJECT_GLBS === undefined) return;
  await page.route("**/api/objects/*.glb", (route) => route.fulfill({ body: readFileSync(join(OBJECT_GLBS, new URL(route.request().url()).pathname.split("/").pop() ?? "")), contentType: "model/gltf-binary" }));
  await page.route("**/api/crew-bodies", async (route) => {
    const answer = await (await route.fetch()).json();
    return route.fulfill({ json: { ...answer, hall: modelOf("hall"), classroom: modelOf("classroom"), crew: answer.crew.map((entry: { agent: string }) => ({ ...entry, body: modelOf(`agent-${entry.agent}`) })) } });
  });
  await page.route("**/api/ring", async (route) => {
    const answer = await (await route.fetch()).json();
    return route.fulfill({ json: { ...answer, ring: answer.ring.map((entry: { project: string }) => ({ ...entry, object: modelOf(entry.project) })) } });
  });
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!STAGE_SHOTS) return;
  await page.waitForTimeout(3000);
  await page.screenshot({ path: join(STAGE_SHOTS, `${name}.png`) });
}

/** Sends a message to a house as the phone does, and waits for its run to end. */
async function run(page: Page, message: string): Promise<void> {
  const endings = () => {
    const log = join(hub.root, "data", "hub-log.jsonl");
    return existsSync(log) ? readFileSync(log, "utf8").split('"run_finished"').length - 1 : 0;
  };
  const before = endings();
  const status = await page.evaluate(
    async ([project, words]) => (await fetch(`/api/houses/${project}/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: words }) })).status,
    [PHONE_PROJECT, message],
  );
  expect(status).toBe(200);
  await expect.poll(endings, { timeout: 20_000 }).toBe(before + 1);
}

/** The stage reads the ring again as soon as it's looked at, so the test needn't wait out its poll. */
const lookAgain = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test("H10: signed out of Claude shows one plain line, and the next good run takes it away", async ({ page }) => {
  const problems = watchProblems(page);
  await dressStage(page);
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 60_000 });
  const notice = page.locator("#signed-out");
  await expect(page.locator("#hint")).toBeVisible();
  await expect(notice).toBeHidden();

  const loginGone = join(hub.root, "claude-home", "signed-out");
  writeFileSync(loginGone, "");
  await run(page, "hello");
  await lookAgain(page);
  await expect(notice).toHaveText("The hub is signed out of Claude. In Termius or on your Mac, run claude auth login");
  await expect(page.locator("#hint")).toBeHidden();
  await shoot(page, "signed-out");
  // The stage sways by itself; held still, its names can be measured.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [[393, 852], [375, 667], [320, 568], [852, 393], [667, 375], [568, 320]]) {
    await page.setViewportSize({ width, height });
    await settle(page);
    // The line may not crowd anyone. How the names sit among themselves is the other specs' business.
    expect((await layoutProblems(page, width, height)).filter((problem) => problem.includes("over the hint")), `${width}x${height}`).toEqual([]);
    await shoot(page, `signed-out-${width}x${height}`);
    const box = (await notice.boundingBox())!;
    expect(box.y + box.height, `${width}x${height}`).toBeLessThanOrEqual(height);
    expect(await notice.evaluate((line) => line.scrollWidth <= line.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 393, height: 659 });
  await settle(page);

  await page.locator(".label", { hasText: "boxcutter" }).focus();
  await page.keyboard.press("Enter");
  const needs = page.locator(".room-status");
  await expect(needs.locator(".need")).toHaveText("The hub is signed out of Claude. In Termius or on your Mac, run claude auth login");
  await expect(needs).not.toContainText("Nothing needs you.");
  await expect(notice).toBeHidden();
  await shoot(page, "signed-out-project");
  await page.keyboard.press("Escape");
  await expect(notice).toBeVisible();

  rmSync(loginGone);
  await run(page, "hello again");
  await lookAgain(page);
  await expect(notice).toBeHidden();
  await shoot(page, "signed-in-again");
  expect(problems).toEqual([]);
});
