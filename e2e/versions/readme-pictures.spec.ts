import { expect, test, type Page } from "@playwright/test";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, REPO, type BootedHub } from "../break-phone/boot";

// The front page's pictures, taken again whenever the app changes its look:
//   README_PICTURES=docs/screenshots npx playwright test e2e/versions/readme-pictures.spec.ts
// The 3D models are the hub's own; every chat, plan and lesson is made up and answered here, so nothing private can show.

const PAGE = "/phone/versions/stage/index.html";
const PICTURES = process.env.README_PICTURES ?? "";
const MODELS = join(REPO, "data", "objects");
/** Long enough for the 3D models to load and the camera to stop. */
const SETTLE_MS = 4500;
let hub: BootedHub;

test.skip(PICTURES === "", "only runs to take the README's pictures");
test.beforeAll(async () => {
  if (PICTURES === "") return;
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter", "money-crew", "content-pipeline"]);
  writeFileSync(join(hub.root, "Projects", "boxcutter", "PLAN.md"), PLAN);
  if (existsSync(MODELS)) cpSync(MODELS, join(hub.root, "data", "objects"), { recursive: true });
});
test.afterAll(async () => hub?.close());

const PLAN = "### 11. Three open times\n- **Status:** done\n\n### 12. The booking page\n- **Status:** current\n\n### 13. A reminder the day before\n- **Status:** not started\n";

const at = (minute: number) => new Date(Date.now() - (20 - minute) * 60_000).toISOString();

const HALL = {
  topic: { id: "booking", title: "Booking page", startedAt: at(0) },
  turns: [
    { who: "you", text: "Booking page is next. What would trip people up?", at: at(1) },
    { who: "agent", agent: "sora", text: "Too many choices up front. Show three open times and a \"see more\".", at: at(2) },
    { who: "agent", agent: "carmina", text: "Two people grabbing the same slot. I'll write that test first.", at: at(3) },
    { who: "agent", agent: "jig", text: "Do you need deposits on day one? That's half the work.", at: at(4) },
    { who: "you", text: "No deposits yet. Go with three times.", at: at(6) },
    { who: "agent", agent: "hexx", text: "On it. I'll ask before I push anything.", at: at(7) },
  ],
  answering: false,
  roster: [],
  topics: [],
};

const ROOM = {
  project: "boxcutter",
  plan: null,
  turns: [
    { who: "you", text: "Is the booking page ready?" },
    { who: "agent", agent: "hexx", label: "Hexx", text: "Built, and the tests pass. It needs your OK to go to GitHub.", short: "Built, and the tests pass. It needs your OK to go to GitHub." },
  ],
  running: true,
  working: null,
  ran: null,
  note: null,
  answering: { agent: "hexx", display: "Hexx" },
  approvals: [{ id: "push-1", words: "Hexx wants to run git push", plain: "Hexx wants to push the booking page to GitHub", risk: "careful" }],
  resumable: false,
  status: null,
  pinned: null,
  crew: [],
  stepsLeft: null,
};

const learner = (name: string, goal: string, level: number, done: number, steps: number) => ({
  name,
  level,
  provenUses: done,
  goals: [{ id: "g1", goal, steps, done }],
  exams: { verdict: "better", series: [{ checks: "role", model: "m", runs: [], verdict: "better" }] },
  thenVsNow: [],
  judgeTrusted: true,
  checkpoint: { start: "2026-12-28", end: "2026-12-30", open: false },
});
const CLASSROOM = {
  crew: [
    learner("sora", "Design screens people get at a glance", 3, 3, 4),
    learner("hexx", "Ship small steps that don't break", 2, 2, 5),
    learner("carmina", "Find the bug before the owner does", 2, 4, 5),
  ],
};

async function openStage(page: Page): Promise<void> {
  await page.route("**/api/hall", (route) => route.fulfill({ json: HALL }));
  await page.route("**/api/classroom", (route) => route.fulfill({ json: CLASSROOM }));
  await page.route("**/api/houses/boxcutter", (route) => route.fulfill({ json: ROOM }));
  // The room's own status says what waits, the way a real run's does.
  await page.route("**/api/ring/boxcutter", async (route) => {
    const detail = await (await route.fetch()).json();
    return route.fulfill({ json: { ...detail, plan: { ...detail.plan, now: { ...detail.plan.now, who: "Hexx", words: "Hexx is on it." } }, crew: [], needs: [{ words: "Hexx wants to push", open: "#" }] } });
  });
  await page.route("**/api/usage", (route) => route.abort());
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".tag[data-agent]")).toHaveCount(10);
  await page.waitForTimeout(SETTLE_MS);
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(PICTURES, { recursive: true });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(PICTURES, `${name}.png`) });
}

const close = (page: Page) => page.locator("#focus").getByRole("button", { name: "Close" }).click();

test.describe("on a phone", () => {
  // The hub is saved to the home screen, so it gets the whole screen without browser bars.
  test.use({ ...iPhone15, viewport: { width: 393, height: 852 } });

  test("home, the Hall, a question waiting on the owner, and the Classroom", async ({ page }) => {
    test.setTimeout(120_000);
    await openStage(page);
    await shoot(page, "phone-home");
    await page.getByRole("button", { name: "Hall, the whole crew" }).click();
    await expect(page.locator("#focus .line")).toHaveCount(HALL.turns.length);
    await page.getByRole("link", { name: "Open full chat" }).click();
    await shoot(page, "phone-hall");
    await page.goto(`${hub.origin}${PAGE}`);
    await page.waitForTimeout(SETTLE_MS);
    await page.locator(".label").filter({ hasText: /^boxcutter$/ }).click();
    await expect(page.locator(".room-request")).toBeVisible();
    await page.locator(".room-request").scrollIntoViewIfNeeded();
    await shoot(page, "phone-approve");
    await close(page);
    await page.getByRole("button", { name: /^Classroom/ }).click();
    await expect(page.locator("#focus-name")).toHaveText("Classroom");
    await shoot(page, "phone-classroom");
  });
});

test.describe("on a laptop", () => {
  test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

  test("home, wide", async ({ page }) => {
    test.setTimeout(120_000);
    await openStage(page);
    await shoot(page, "home");
  });
});
