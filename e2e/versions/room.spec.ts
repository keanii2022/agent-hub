import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { drawnBoxes, roomOf, settle } from "./stage-kit";

// A project's room on the 3D home (step 169): tap a project, talk to its crew right there.
// Sends go to the test hub's fake claude ("You said: …") or are answered here: no real reply ever starts.
// STAGE_SHOTS=<folder> saves screenshots.

const PAGE = "/phone/versions/stage/index.html";
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter", "money-crew", "content-pipeline", "demo-day"]);
  // The Projects sheet offers folders with a plan.
  writeFileSync(join(hub.root, "Projects", "demo-day", "PLAN.md"), "a project\n");
  writePlanHistory(join(hub.root, "Projects", "boxcutter"));
});
test.afterAll(async () => hub?.close());

const LONG_STEP = "The booking page with every opening, a deposit and a reminder the day before";

/** A plan whose step 11 was marked done in a commit from yesterday. */
function writePlanHistory(folder: string): void {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const at = yesterday.toISOString();
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: folder, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  const commitPlan = (eleven: string, twelve: string) => {
    writeFileSync(join(folder, "PLAN.md"), `### 11. Inbox rules\n- **Status:** ${eleven}\n\n### 12. The desk screen\n- **Status:** ${twelve}\n\n### 13. ${LONG_STEP}\n- **Status:** not started\n`);
    git("add", "PLAN.md");
    git("commit", "-m", "plan");
  };
  git("init");
  commitPlan("current", "not started");
  commitPlan("done", "current");
}

test.use({ ...iPhone15 });

async function openStage(page: Page, search = ""): Promise<string[]> {
  await page.goto(hub.pairLink);
  // The pair link pairs on the door page, then lands on the stage.
  await page.waitForURL(`**${PAGE}`);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${message.text()} ${message.location().url}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`${hub.origin}${PAGE}${search}`);
  return problems;
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.STAGE_SHOTS) return;
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${process.env.STAGE_SHOTS}/${name}.png` });
}

const panel = (page: Page) => page.locator("#focus");
const box = (page: Page) => panel(page).locator(".room .say-field");

async function openProject(page: Page, name: string): Promise<void> {
  await page.locator(".label").filter({ hasText: new RegExp(`^${name}$`) }).click();
  await expect(page.locator("#focus-name")).toHaveText(name);
  await expect(panel(page).locator(".room-lines")).toBeVisible();
}

const PROJECTS = ["boxcutter", "money crew", "content pipeline"];

test("each project's room is an open chat: an empty box, no suggestion pills, nothing sent on its own", async ({ page }) => {
  const problems = await openStage(page);
  const sends: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/send")) sends.push(request.url());
  });
  for (const name of PROJECTS) {
    await openProject(page, name);
    await expect(panel(page).locator(".room-ask, .room-asks")).toHaveCount(0);
    await expect(box(page)).toHaveValue("");
    await expect(box(page)).toBeEditable();
    // Its status stays on top, compact.
    await expect(panel(page).locator(".room-status .focus-part, .room-status .focus-calm").first()).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "New topic" })).toHaveCount(0);
    await shoot(page, `room-${name.replace(/ /g, "-")}`);
    await panel(page).getByRole("button", { name: "Close" }).click();
    await expect(panel(page)).toBeHidden();
  }
  expect(sends).toEqual([]);
  expect(problems).toEqual([]);
});

test("send shows the crew's reply as a bubble in the room", async ({ page }) => {
  const problems = await openStage(page);
  await openProject(page, "content pipeline");
  await box(page).fill("What steps are left?");
  await panel(page).getByRole("button", { name: "Send" }).click();
  await expect(box(page)).toHaveValue("");
  const lines = panel(page).locator(".room-lines");
  await expect(lines.locator(".line.you").last()).toContainText("What steps are left?");
  await expect(lines.locator(".line.them").last()).toContainText("You said: What steps are left?", { timeout: 20_000 });
  await expect(lines.locator(".line.them .line-who").last()).not.toBeEmpty();
  await expect(panel(page).getByRole("button", { name: "Stop" })).toBeHidden();
  await shoot(page, "room-sent");
  // It's the same chat after closing and coming back.
  await panel(page).getByRole("button", { name: "Close" }).click();
  await openProject(page, "content pipeline");
  await expect(lines.locator(".line.them").last()).toContainText("You said: What steps are left?");
  expect(problems).toEqual([]);
});

const turnsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => (index % 2 === 0 ? { who: "you", text: `Question ${index}` } : { who: "agent", agent: "hexx", label: "Hexx", text: `Answer ${index}`, short: `Answer ${index}` }));

async function fakeRead(page: Page, project: string, read: Record<string, unknown>): Promise<void> {
  await page.route(`**/api/houses/${project}`, (route) =>
    route.fulfill({ json: { project, plan: null, turns: [], running: false, working: null, ran: null, note: null, answering: null, approvals: [], resumable: false, status: null, pinned: null, crew: [], stepsLeft: null, ...read } }),
  );
}

const planLines = (page: Page) => panel(page).locator(".plan-lines");
const planLine = (page: Page, label: string) => planLines(page).locator(".plan-line").filter({ has: page.locator(".plan-label", { hasText: new RegExp(`^${label}$`) }) });

test("over the chat: the step being built and who's on it, the next one, and the last one done", async ({ page }) => {
  const problems = await openStage(page);
  await openProject(page, "boxcutter");
  await expect(planLine(page, "Now").locator(".plan-words > *")).toHaveText(["Step 12, The desk screen.", "Nobody's on it right now."]);
  await expect(planLine(page, "Next")).toContainText(`Step 13, ${LONG_STEP}`);
  await expect(planLine(page, "Last done").locator(".plan-words > *")).toHaveText(["Step 11, Inbox rules,", "yesterday"]);
  // A long name is cut on its own line, never wider than the panel.
  const step = planLine(page, "Next").locator(".plan-step");
  const cut = await step.evaluate((name) => ({ whole: name.scrollWidth, shown: name.clientWidth, lines: name.getClientRects().length }));
  expect(cut.whole).toBeGreaterThan(cut.shown);
  expect(cut.lines).toBe(1);
  const heights = await panel(page).evaluate((sheet) => ({ panel: sheet.clientHeight, room: sheet.querySelector(".room")!.clientHeight }));
  expect(heights.room).toBeGreaterThan(heights.panel / 2);
  await panel(page).getByRole("button", { name: "Close" }).click();
  await openProject(page, "content pipeline");
  await expect(planLines(page)).toHaveText("No plan written for this one yet.");
  expect(problems).toEqual([]);
});

test("the plan's lines fold away while Keani types and come back after, with the chat still on its newest line", async ({ page }) => {
  await fakeRead(page, "boxcutter", { turns: turnsOf(40) });
  const problems = await openStage(page);
  await openProject(page, "boxcutter");
  const newest = panel(page).locator(".room-lines .line").last();
  const linesTall = () => planLines(page).evaluate((lines) => lines.clientHeight);
  await expect(planLine(page, "Now")).toBeVisible();
  await expect(newest).toBeInViewport({ ratio: 0.9 });
  await shoot(page, "room-plan-lines");
  const tall = await linesTall();
  await box(page).fill("How's the desk screen going?");
  await expect(planLine(page, "Now")).toBeHidden();
  await expect.poll(linesTall).toBe(0);
  await shoot(page, "room-plan-lines-typing");
  await box(page).blur();
  await expect(planLine(page, "Now")).toBeVisible();
  await expect.poll(linesTall).toBe(tall);
  await expect(newest).toBeInViewport({ ratio: 0.9 });
  expect(problems).toEqual([]);
});

test("a long chat opens on the newest and scrolls back", async ({ page }) => {
  await fakeRead(page, "boxcutter", { turns: turnsOf(40) });
  const problems = await openStage(page);
  await openProject(page, "boxcutter");
  const lines = panel(page).locator(".room-lines");
  await expect(lines.locator(".line")).toHaveCount(40);
  await expect(lines.locator(".line").last()).toBeInViewport();
  const room = await lines.evaluate((list) => ({ tall: list.scrollHeight, shown: list.clientHeight, at: list.scrollTop }));
  expect(room.tall).toBeGreaterThan(room.shown);
  expect(room.at).toBeGreaterThan(0);
  await lines.hover();
  await page.mouse.wheel(0, -20_000);
  await expect(lines.locator(".line").first()).toBeInViewport();
  // The box stays on screen under the chat.
  const field = (await box(page).boundingBox())!;
  expect(field.y + field.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await shoot(page, "room-scrolled");
  expect(problems).toEqual([]);
});

test("while a reply is coming it shows who's typing and a Stop that stops it", async ({ page }) => {
  await fakeRead(page, "money-crew", { turns: turnsOf(2), running: true, answering: { agent: "benjamin", display: "Benjamin" }, working: "Using Read" });
  const stops: unknown[] = [];
  await page.route("**/api/houses/money-crew/stop", (route) => {
    stops.push(route.request().postDataJSON());
    return route.fulfill({ json: { stopped: true } });
  });
  await openStage(page);
  await openProject(page, "money crew");
  const typing = panel(page).locator(".line.typing");
  await expect(typing).toContainText("Benjamin");
  await expect(typing).toContainText("typing…");
  await expect(panel(page).getByRole("button", { name: "Send" })).toBeHidden();
  await shoot(page, "room-typing");
  await panel(page).getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => stops.length).toBe(1);
});

test("a request the crew waits on is answered in the room", async ({ page }) => {
  await fakeRead(page, "boxcutter", { turns: turnsOf(2), running: true, answering: { agent: "hexx", display: "Hexx" }, approvals: [{ id: "req-1", words: "Hexx wants to run npm test", plain: "Hexx wants to run the tests", risk: "everyday" }] });
  const answers: unknown[] = [];
  await page.route("**/api/houses/boxcutter/answer", (route) => {
    answers.push(route.request().postDataJSON());
    return route.fulfill({ json: { answered: true } });
  });
  await openStage(page);
  await openProject(page, "boxcutter");
  const request = panel(page).locator(".room-request");
  await expect(request).toContainText("Hexx wants to run the tests");
  await shoot(page, "room-request");
  await request.getByRole("button", { name: "Allow" }).click();
  await expect.poll(() => answers).toEqual([{ id: "req-1", choice: "allow" }]);
});

test("?open= goes straight to a project's room, and it closes by swiping down", async ({ page }) => {
  const problems = await openStage(page, "?open=money-crew");
  await expect(page.locator("#focus-name")).toHaveText("money crew");
  await expect(box(page)).toBeVisible();
  const head = (await panel(page).locator(".focus-head").boundingBox())!;
  await page.mouse.move(head.x + head.width / 2, head.y + 6);
  await page.mouse.down();
  await page.mouse.move(head.x + head.width / 2, head.y + 60, { steps: 4 });
  await page.mouse.move(head.x + head.width / 2, head.y + 160, { steps: 4 });
  await page.mouse.up();
  await expect(panel(page)).toBeHidden();
  expect(problems).toEqual([]);
});

// The home-screen app on a phone with a notch: the buttons sit lower than in the browser.
for (const { width, height, top, bottom } of [
  { width: 393, height: 852, top: 59, bottom: 34 },
  { width: 402, height: 714, top: 0, bottom: 0 },
  { width: 375, height: 667, top: 20, bottom: 0 },
]) {
  test(`an open project stands clear of the top buttons at ${width}x${height}, notch ${top}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const devtools = await page.context().newCDPSession(page);
    await devtools.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, bottom } });
    await openStage(page);
    await settle(page);
    await openProject(page, "boxcutter");
    await page.waitForTimeout(900);
    await shoot(page, `room-clear-${width}x${height}`);
    const { topBottom } = await roomOf(page);
    const sheetTop = (await panel(page).boundingBox())!.y;
    const stands = (await drawnBoxes(page)).find((each) => each.kind === "project" && each.name === "boxcutter")!;
    expect(topBottom).toBeGreaterThanOrEqual(top + 44);
    expect(stands.top).toBeGreaterThanOrEqual(topBottom);
    expect(stands.bottom).toBeLessThanOrEqual(sheetTop);
  });
}
