import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";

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
});
test.afterAll(async () => hub?.close());

test.use({ ...iPhone15 });

async function openStage(page: Page, search = ""): Promise<string[]> {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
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
const chips = (page: Page) => panel(page).locator(".room-ask");

async function openProject(page: Page, name: string): Promise<void> {
  await page.locator(".label").filter({ hasText: new RegExp(`^${name}$`) }).click();
  await expect(page.locator("#focus-name")).toHaveText(name);
  await expect(panel(page).locator(".room-lines")).toBeVisible();
}

const ASKS: Record<string, string[]> = {
  boxcutter: ["Work on the site", "Ask about the portal", "Ask about a client"],
  "money crew": ["What paths can we take?", "How are we earning?"],
  "content pipeline": ["Pick up where we left off", "What steps are left?"],
};

test("each project's room has its own quick asks, and a chip fills the box without sending", async ({ page }) => {
  const problems = await openStage(page);
  const sends: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/send")) sends.push(request.url());
  });
  for (const [name, asks] of Object.entries(ASKS)) {
    await openProject(page, name);
    await expect(chips(page)).toHaveText(asks);
    await chips(page).last().click();
    await expect(box(page)).toHaveValue(asks.at(-1)!);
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

test("a project with no quick asks of its own gets the general pair", async ({ page }) => {
  await openStage(page);
  await page.getByRole("button", { name: "Projects" }).click();
  await page.locator("#sheet").getByRole("button", { name: "Add demo-day" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await openProject(page, "demo day");
  await expect(chips(page)).toHaveText(["What's next?", "Where are we?"]);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await page.getByRole("button", { name: "Projects" }).click();
  await page.locator("#sheet").getByRole("button", { name: "Remove demo-day" }).click();
});

test("send shows the crew's reply as a bubble in the room", async ({ page }) => {
  const problems = await openStage(page);
  await openProject(page, "content pipeline");
  await chips(page).filter({ hasText: "What steps are left?" }).click();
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
  await expect(chips(page)).toHaveText(ASKS["money crew"]);
  const head = (await panel(page).locator(".focus-head").boundingBox())!;
  await page.mouse.move(head.x + head.width / 2, head.y + 6);
  await page.mouse.down();
  await page.mouse.move(head.x + head.width / 2, head.y + 60, { steps: 4 });
  await page.mouse.move(head.x + head.width / 2, head.y + 160, { steps: 4 });
  await page.mouse.up();
  await expect(panel(page)).toBeHidden();
  expect(problems).toEqual([]);
});
