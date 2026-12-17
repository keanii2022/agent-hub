import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { bootHub, iPhone15, REPO, type BootedHub } from "../break-phone/boot";
import { memberOf, richClassroom, seedAsk, seedSchool } from "./team-c-fixture";

// Break team C: Home on the phone (phone/versions/home/). Each test.fail is one logged problem in
// docs/break-log/team-c.md (its id is in the title). The assertion is what SHOULD happen, so the test
// "passes" while the problem is there and turns red the day it's fixed: then drop the .fail.
// Made-up hub in a temp folder; nothing here is sent to the crew.

const PAGE = "/phone/versions/home/index.html";
const SHOTS = join(REPO, "docs", "break-log", "shots");
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
  seedSchool(hub.root);
  // Six crew waiting at once: Mars first.
  for (const agent of ["mars", "jig", "hexx", "maya", "neo", "sora"]) seedAsk(hub.root, agent, `c-ask-${agent}`);
});
test.afterAll(async () => hub?.close());
test.describe.configure({ mode: process.env.BREAK_SHOW ? "default" : "serial" });
test.use({ ...iPhone15, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function home(page: Page, classroom?: unknown): Promise<void> {
  if (classroom !== undefined) await page.route("**/api/classroom", (route) => route.fulfill({ json: classroom }));
  await page.goto(hub.pairLink);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator("#hero-line")).not.toHaveText("Signing on…");
}

async function openClassroom(page: Page): Promise<void> {
  await page.locator("#buddies .classroom-row").click();
  await expect(page.locator("#window .frame.classroom")).toBeVisible();
  await page.waitForTimeout(700);
}

const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOTS, `${name}.png`) });

test("C1 a walking crew member paints over the open classroom (and every phone window)", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page, richClassroom());
  await openClassroom(page);
  await shot(page, "C1-walker-over-classroom");
  const onTop = await page.evaluate(() => {
    // The floor ignores taps, so turn hit-testing on to ask what's painted on top at each walker.
    for (const element of document.querySelectorAll<HTMLElement>("#hero .floor, #hero .walker")) element.style.pointerEvents = "auto";
    return [...document.querySelectorAll("#hero .walker")].map((walker) => {
      const box = walker.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest("#window") !== null;
    });
  });
  expect(onTop.length).toBeGreaterThan(0);
  expect(onTop.every(Boolean)).toBe(true);
});

test("C2 one then-vs-now record without a date blanks the whole classroom", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await home(page, { crew: [memberOf("sora", { thenVsNow: [{ newer: "creations/a", older: "creations/b", winner: "newer", why: "Clearer." }] })] });
  await page.locator("#buddies .classroom-row").click();
  await page.waitForTimeout(700);
  await shot(page, "C2-classroom-blank");
  expect(errors).toEqual([]);
  await expect(page.locator("#window .desk-name")).toHaveText("Sora");
});

test("C3 an untrusted judge's pick is shown as a fact", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  const classroom = richClassroom() as { crew: Record<string, unknown>[] };
  for (const member of classroom.crew) {
    member.judgeTrusted = false;
    member.thenVsNow = (member.thenVsNow as Record<string, unknown>[]).map((each) => ({ ...each, judgeNote: "judge not trusted yet" }));
  }
  await home(page, classroom);
  await openClassroom(page);
  await page.locator("#window .tvn").scrollIntoViewIfNeeded();
  await shot(page, "C3-untrusted-judge");
  await expect(page.locator('#window .piece[data-lit="won"]')).toHaveCount(0);
});

test("C4 a member with no level numbers reads 'NaN more real wins to level NaN'", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page, { crew: [{ name: "neo", goals: [], exams: { verdict: "not enough yet", series: [] }, thenVsNow: [] }] });
  await openClassroom(page);
  await shot(page, "C4-nan-level");
  expect(await page.locator("#window").innerText()).not.toMatch(/NaN|undefined/);
});

test("C5 when the classroom can't load it says nobody's been to class", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await page.route("**/api/classroom", (route) => route.abort());
  await home(page);
  await openClassroom(page);
  await shot(page, "C5-classroom-failed-says-empty");
  await expect(page.locator("#window")).not.toContainText("No one’s been to class yet.");
});

test("C7 six callers at once: the front row runs off the floor", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page);
  await expect(page.locator("#hero .floor .walker")).toHaveCount(6);
  await page.waitForTimeout(1500);
  await shot(page, "C7-six-callers-floor");
  const spill = await page.evaluate(() => {
    const floor = document.querySelector("#hero .floor")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>("#hero .floor .walker")].map((walker) => Number(walker.dataset.x) + 96 - floor.width).filter((over) => over > 0);
  });
  expect(spill).toEqual([]);
});

test("C8 a walker changing its mind mid-walk jumps instead of turning around", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page);
  const jump = await page.evaluate(async (module) => {
    const { walkersOf } = await import(module);
    const walkers = walkersOf();
    walkers.root.style.width = "342px";
    document.body.append(walkers.root);
    walkers.update(new Map([["sora", { agent: "sora", presence: "online" }]]));
    walkers.update(new Map([["sora", { agent: "sora", presence: "needs" }]]), [{ from: "sora" }]);
    await new Promise((done) => setTimeout(done, 900));
    const sora = walkers.root.querySelector(".walker") as HTMLElement;
    const xNow = () => new DOMMatrix(getComputedStyle(sora).transform === "none" ? undefined : getComputedStyle(sora).transform).m41 || Number.parseFloat(getComputedStyle(sora).translate);
    const midway = xNow();
    walkers.update(new Map([["sora", { agent: "sora", presence: "online" }]]));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return Math.abs(xNow() - midway);
  }, "/phone/versions/home/walkers.js");
  expect(jump).toBeLessThan(20);
});

test("C9 ten crew with long names: seat names run into each other", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  const names = ["benjamin", "big-bro", "carmina", "hexx", "jig", "mars", "maya", "mello", "neo", "maximiliano-de-la-cruz-the-third"];
  await home(page, { crew: names.map((name) => memberOf(name)) });
  await openClassroom(page);
  await page.locator("#window .seats").evaluate((seats) => (seats.scrollLeft = seats.scrollWidth));
  await page.waitForTimeout(300);
  await shot(page, "C9-ten-long-names");
  const spill = await page.locator("#window .seat").evaluateAll((seats) => seats.filter((seat) => seat.scrollWidth > seat.clientWidth + 1).length);
  expect(spill).toBe(0);
});

test("C10 piece names lose their capitals: 'UX laws' reads 'Ux laws'", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page, richClassroom());
  await openClassroom(page);
  await page.locator("#window .tvn").scrollIntoViewIfNeeded();
  await shot(page, "C10-ux-laws");
  await expect(page.locator('#window .piece[data-side="older"] .piece-name')).toHaveText("UX laws");
});

test("C11 a locked hub leaves the phone on a page with no way out", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await page.goto(hub.pairLink);
  await page.route("**/api/**", (route) => route.fulfill({ status: 401, json: { locked: true } }));
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator("#pair")).toBeVisible();
  await shot(page, "C11-locked-dead-end");
  await expect(page.locator("#pair").locator("a, button:visible")).not.toHaveCount(0);
});

test("C12 the classroom's small controls are under 44px tall", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page, richClassroom());
  await openClassroom(page);
  const heights = await page.evaluate(() =>
    Object.fromEntries(["#window .back", "#window .talk-top", "#window .step[data-done=yes]", "#window .record-toggle", "#sound"].map((selector) => [selector, Math.round(document.querySelector(selector)!.getBoundingClientRect().height)])),
  );
  for (const [selector, height] of Object.entries(heights)) expect.soft(height, selector).toBeGreaterThanOrEqual(44);
  expect(Object.values(heights).every((height) => height >= 44)).toBe(true);
});

test("C13 the not-paired page tells Keani to run a terminal command", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await page.route("**/api/**", (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator("#pair")).toBeVisible();
  await shot(page, "C13-pair-jargon");
  expect(await page.locator("#pair").innerText()).not.toMatch(/npm|hub:phone|--/);
});

test("C14 six callers: the hero shows four faces and no count of the rest", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page);
  await expect(page.locator("#hero-go .caller")).toHaveCount(1);
  const faces = await page.locator("#hero-go .caller, #hero-go .caller-next").count();
  const said = await page.locator("#hero").innerText();
  // Six are waiting: either all six faces, or a "+2" that says more are behind.
  expect(faces === 6 || /\+\s?2|6 waiting|2 more/.test(said)).toBe(true);
});

test("C15 dim labels: the report card dates and 'vs' fail contrast", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page, richClassroom());
  await openClassroom(page);
  const ratios = await page.evaluate(() => {
    const luminance = (color: string) => {
      const [r, g, b] = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map((value) => Number(value) / 255).map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const background = luminance("rgb(10, 12, 13)");
    return ["#window .card-span", "#window .tvn-vs", "#window .seat-tag"].map((selector) => {
      const color = getComputedStyle(document.querySelector(selector)!).color;
      const alpha = Number((color.match(/[\d.]+/g) ?? [])[3] ?? 1);
      const ratio = (luminance(color) + 0.05) / (background + 0.05);
      return 1 + (ratio - 1) * alpha;
    });
  });
  for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
});

test("C16 VoiceOver skips the goal's step count: the label sits on a plain div", async ({ page }) => {
  test.fail(!process.env.BREAK_SHOW);
  await home(page, richClassroom());
  await openClassroom(page);
  const steps = page.locator("#window .steps").first();
  await expect(steps).toHaveAttribute("aria-label", /steps done/);
  await expect(steps).toHaveAttribute("role", /group|img|list/);
});

test("C17 the whole record and the conference say 'this window'", async ({ page }) => {
  const classroom = richClassroom() as { crew: Record<string, unknown>[]; conference: { text: string } };
  // The exact lines scripts/crew/office.ts writes into the conference and the folder.
  classroom.conference.text = "Sora is in Pre-K. As our Designer, they're at level 2. No new proof of growth since the last checkpoint.";
  classroom.crew[1].folder = "# Sora\n\n## Strengths\n- Nothing shown yet since the last checkpoint.\n\n## Stuck spots\n- Ship a calm screen: no new proof since the last checkpoint (2 of 4)\n";
  await home(page, classroom);
  await openClassroom(page);
  await page.locator("#window .seat", { hasText: "Sora" }).click({ timeout: 5000 });
  await page.locator("#window .record-toggle").dispatchEvent("click");
  await page.locator("#window .record-sheet").scrollIntoViewIfNeeded();
  await shot(page, "C17-this-window");
  expect(await page.locator("#window").innerText()).not.toMatch(/this window/);
});
