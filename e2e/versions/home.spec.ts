import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHubStore } from "../../lib/store";
import { bootHub, iPhone15, PHONE_PROJECT, REPO, type BootedHub } from "../break-phone/boot";

test.skip(true, "Step 159: this old prototype page now lands on the stage; its files go in the delete step.");

// The "home" trial phone page (phone/versions/home/): Buddy List's bones,
// Lobby's level-ups and Afterglow's one line, in an empty mall at night. On
// the real hub:phone server with the fake claude and an invented hub. The
// first test is 8am: nothing waiting, most of the crew away. Then an ask and
// a yes arrive. Every line here is made up and lives only in this test's temp
// folder (H10). HOME_SHOTS=1 saves screenshots into docs/references/swarm/home/.

const PAGE = "/phone/versions/home/index.html";
const SHOTS = join(REPO, "docs", "references", "swarm", "home");
const MONEY_HOUSE = "money-crew";
const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";

let hub: BootedHub;

function writeMoney(): string {
  const folder = join(mkdtempSync(join(tmpdir(), "home-money-")), MONEY_HOUSE);
  mkdirSync(join(folder, "lanes"), { recursive: true });
  writeFileSync(join(folder, "lanes", "kit.md"), "# Starter kit\n\nStatus: live\nLast moved: 2026-12-10T10:00:00Z\n\n## Numbers\nSales: 120\nCosts: 30\n\n## To do\n- [ ] keani: sign up\n- [ ] hexx: write the listing\n");
  return folder;
}

function writeSchool(root: string): void {
  const school = join(root, "data", "crew-school");
  const today = new Date().toISOString().slice(0, 10);
  const at = new Date().toISOString();
  const member = (agent: string, files: Record<string, string>) => {
    mkdirSync(join(school, agent, "creations"), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(school, agent, file), text);
  };
  member("sora", {
    "learned.md": `# sora\n\n## ${today} Quiet motion\nTitle: Quiet motion\nSource: a book on motion design.\n\n## 2026-12-10 five-second-test\n\nShow a screen for five seconds, then ask what it was for. What people remember is what the screen says.\n\n## 2026-12-04 Contrast\n\nBody text needs 4.5 to 1 against its background.\n\n## 2026-11-20 Grids\n\nAn older lesson that stays off the strip.\n`,
    "goals.json": JSON.stringify([{ goal: "Ship a calm screen", kind: "my own growth", steps: 4, done: 2, updated: today }]),
    "used.jsonl": lines({ at, run: "run-sora-1", lesson: "Quiet motion", how: "Slowed the card animation.", project: PHONE_PROJECT, result: "caught 2 jumpy screens" }),
    "creations/calm-card.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#241d30"/><rect x="2" y="2" width="4" height="4" fill="#f2b134"/></svg>',
  });
  const task = (id: string, pass: boolean) => ({ id, pass, missed: [], said: "An answer." });
  const side = (tasks: ReturnType<typeof task>[]) => ({ passed: tasks.filter((one) => one.pass).length, total: tasks.length, score: 0, tasks });
  member("jig", {
    "learned.md": `## ${today} premortem\n\nAssume the plan already failed and list why.\n`,
    "checks.jsonl": lines({ at, model: "haiku", checks: "v1", lessons: 1, ...side([task("ranked-risks", true), task("bad-math", true)]), without: side([task("ranked-risks", false), task("bad-math", true)]), costUsd: 0.001 }),
  });
}

function writeAsk(root: string): void {
  const store = openHubStore(join(root, "data", "hub.sqlite"));
  try {
    const added = store.addLines([
      {
        project: PHONE_PROJECT,
        agent: "mars",
        request: "POST-1",
        step: "gate",
        status: "needs_human",
        when: new Date().toISOString(),
        demo: false,
        id: "home-ask-1",
        what: "Post the launch note?",
        choices: [
          { id: "approve", label: "Post it" },
          { id: "edit", label: "Change it" },
          { id: "reject", label: "Not yet" },
        ],
        details: { title: "Launch post", draft: "Kites are back for spring.", kind: "post", notesNeededFor: ["edit"] },
      },
    ]);
    if (!added.every((result) => result.ok)) throw new Error(`the invented ask was refused: ${JSON.stringify(added)}`);
  } finally {
    store.close();
  }
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  process.env.HUB_MONEY_FOLDER = writeMoney();
  hub = await bootHub([MONEY_HOUSE]);
  writeSchool(hub.root);
});
test.afterAll(async () => hub?.close());

async function pair(page: Page): Promise<void> {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.HOME_SHOTS) return;
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** Shots taken mid-fade show the list through an overlay, so wait until its own animations are done. */
async function settled(target: Locator): Promise<void> {
  await expect.poll(() => target.evaluate((element) => element.getAnimations({ subtree: true }).every((animation) => animation.playState === "finished") && getComputedStyle(element).opacity === "1")).toBe(true);
}

const buddy = (page: Page, name: string) => page.locator("#buddies .buddy").filter({ has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) });
const group = (page: Page, presence: string) => page.locator(`#buddies .group[data-presence="${presence}"]`);
const chat = (page: Page) => page.locator("#window");
const backToList = (page: Page) => chat(page).getByRole("button", { name: "Back to the buddy list" }).click();
const walker = (page: Page, agent: string) => page.locator(`#hero .floor .walker[data-agent="${agent}"]`);
/** The sheet a walker is playing really loaded, at 14, 12 or 12 frames of 256 x 320. */
const sheetLoaded = (target: Locator) => target.evaluate(async (element) => {
  const url = getComputedStyle(element).backgroundImage.slice(5, -2);
  const sheet = new Image();
  sheet.src = url;
  await sheet.decode().catch(() => null);
  return sheet.naturalHeight === 320 && sheet.naturalWidth % 256 === 0;
});
const plainWords = async (page: Page) => expect(await page.locator("body").innerText()).not.toMatch(/home-ask-1|[0-9a-f]{8}-[0-9a-f]{4}-|\bH\d{1,2}\b|undefined|NaN|\[object|\(0\//);

test.describe.configure({ mode: "serial" });

test.describe("phone", () => {
  test.use({ ...iPhone15, viewport: { width: 390, height: 844 } });

  test.describe(() => {
    // The phone's service worker answers before a route can, so it sits this one out.
    test.use({ serviceWorkers: "block" });
    test("a bust that won't load falls back to the silhouette", async ({ page }) => {
      await page.route("**/crew-sora.png", (route) => route.fulfill({ status: 404 }));
      await pair(page);
      await page.goto(`${hub.origin}${PAGE}`);
      await expect(buddy(page, "Sora").locator(".face-crop .portrait")).toBeVisible();
    });

    test("the classroom: goals light up with proof, then vs now, an unsure judge, a new member", async ({ page }) => {
      const now = Date.now();
      const iso = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
      const exams = (verdict: string, runs: number) => ({ verdict, comparedOn: runs > 0 ? { checks: "v1", model: "haiku" } : null, series: runs > 0 ? [{ checks: "v1", model: "haiku", runs: Array.from({ length: runs }, (_, at) => ({ at: iso(9 - at), score: 0.5 + at / 10, passed: 3 + at, total: 6 })), verdict }] : [] });
      const classroom = {
        crew: [
          { name: "mello", level: 1, provenUses: 2, levelStartsAt: 1, nextLevelAt: 4, goals: [{ id: "catch-more", goal: "Catch more real bugs", kind: "for Keani", steps: 3, done: 0, proof: [] }], exams: exams("not enough yet", 1), thenVsNow: [{ at: iso(1), newer: "creations/review-map", older: "creations/first-pass.md", winner: "unsure", why: "First read picked newer: x. Second read picked older: y.", model: "haiku", judge: "jig", tooSoon: true }] },
          { name: "neo", level: 0, provenUses: 0, levelStartsAt: 0, nextLevelAt: 1, goals: [], exams: exams("not enough yet", 0), thenVsNow: [] },
          {
            name: "sora",
            level: 2,
            provenUses: 5,
            levelStartsAt: 4,
            nextLevelAt: 9,
            goals: [
              { id: "calm-screen", goal: "Ship a calm screen", kind: "for Keani", steps: 4, done: 2, proof: [{ at: iso(6), goal: "calm-screen", kind: "creation", ref: "creations/five-second-test", note: "Made creations/five-second-test at school." }, { at: iso(0.2), goal: "calm-screen", kind: "job", ref: "run-1a2b3c4d", note: "Used a lesson on a real job (run run-1a2b3c4d)." }] },
              { id: "model-3d", goal: "Model a real object in 3D", kind: "my own growth", steps: 5, done: 1, proof: [{ at: iso(2), goal: "model-3d", kind: "exam", ref: "2026-12-14T10:00:00Z", note: "Passed every task." }] },
            ],
            exams: exams("better", 3),
            thenVsNow: [{ at: iso(0.5), newer: "creations/five-second-test", older: "creations/ux-laws", winner: "newer", why: "The newer piece is a usable layout with a clear first read, while the older one is a generic checklist.", model: "haiku", judge: "mello", tooSoon: false }],
            stage: { name: "Pre-K", band: "Early", since: "2026-12-16T08:00:00.000Z" },
            tier: 2,
            checkpoint: { start: "2027-01-13", end: "2027-01-19", open: false },
            reportCard: {
              at: "2026-12-16T22:43:24.556Z",
              window: { name: "Window 1", start: "2026-12-16T08:00:00.000Z", end: "2027-01-13T08:00:00.000Z" },
              goals: [
                { id: "calm-screen", goal: "Ship a calm screen", mark: "developing", label: "developing", done: 2, steps: 4 },
                { id: "model-3d", goal: "Model a real object in 3D", mark: "beginning", label: "beginning", done: 1, steps: 5 },
              ],
            },
            folder: "# Sora: lifelong folder\n\nRole: Designer. Level 2.\nStage: Pre-K (Early), since 2026-12-16.\n\n## Strengths\n- Newest work beat older work in a blind judging\n\n## Stage record (kept for life)\n\n### Pre-K (Early): 2026-12-16 to now\nBest work:\n- Ship a calm screen: creations/five-second-test (creation, 2026-12-16)\n",
          },
        ],
        conference: {
          window: "window-1",
          at: "2026-12-16T22:43:24.556Z",
          text: "Mello is in Pre-K. As our Reviewer, they're at level 1. No new proof of growth this window. Next goal: Catch more real bugs, 0 of 3 steps done.\n\nNeo is in Pre-K. As our Researcher, they're at level 0. Nothing stuck right now.\n\nSora is in Pre-K. As our Designer, they're at level 2. Got better at Ship a calm screen with 2 new steps and their role check score. Next goal: Ship a calm screen, 2 of 4 steps done.",
        },
      };
      await page.route("**/api/classroom", (route) => route.fulfill({ json: classroom }));
      await pair(page);
      await page.goto(`${hub.origin}${PAGE}`);

      // The way in sits under Crew chat, lit because Sora earned a step today.
      const row = page.locator("#buddies .classroom-row");
      await expect(row).toHaveAttribute("data-live", "yes");
      await expect(row).toContainText("Sora earned a step");
      await row.click();

      // Opens on whoever moved last: Sora's desk.
      const room = chat(page);
      await expect(room.locator(".seat")).toHaveCount(3);
      await expect(room.locator('.seat[aria-pressed="true"]')).toContainText("Sora");
      await expect(room.locator(".desk-name")).toHaveText("Sora");
      await expect(room.locator(".desk-hint")).toHaveText("4 more real wins to level 3");
      const calm = room.locator(".desk-goal").filter({ hasText: "Ship a calm screen" });
      await expect(calm.locator('.step[data-done="yes"]')).toHaveCount(2);
      await expect(calm.locator('.step[data-done="no"]')).toHaveCount(2);
      await expect(room.locator(".trend")).toHaveAttribute("data-way", "up");
      await expect(room.locator(".trend")).toHaveText("getting better");
      await expect(room.locator('.piece[data-lit="won"]')).toContainText("Five second test");
      await expect(room.locator('.piece[data-side="older"]')).toHaveAttribute("data-lit", "lost");
      await expect(room.locator(".tvn-why")).toHaveText(/^The newer piece is a usable layout/);
      await expect(room.locator(".tvn-soon")).toHaveCount(0);

      // A lit step tells what earned it, in one plain line.
      await calm.locator('.step[data-done="yes"]').first().click();
      await expect(calm.locator(".step-proof")).toContainText("Made “Five second test”");
      await shoot(page, "phone-9-classroom-proof");

      // The school side, in plain words: grade, help, next checkpoint, marks, the whole record, the conference.
      await expect(room.locator(".stand")).toHaveText(["Pre-KGrade", "Extra helpHelp", "Jan 13Next checkpoint"]);
      await expect(room.locator('.stand[data-lit="yes"]')).toHaveCount(1);
      await expect(calm.locator(".mark-word")).toHaveText("Developing");
      await expect(calm.locator('.notch[data-on="yes"]')).toHaveCount(2);
      await expect(room.locator(".card-span")).toHaveText("Report card Dec 16 to Jan 13");
      const talk = room.locator(".talk");
      await expect(talk.locator(".talk-said:visible")).toHaveCount(1);
      await expect(talk.locator(".talk-said:visible")).toContainText("Sora is in Pre-K.");
      await talk.locator(".talk-top").click();
      await expect(talk.locator(".talk-said:visible")).toHaveCount(3);
      await expect(talk.locator(".talk-more")).toHaveText("Less");
      await shoot(page, "phone-12-classroom-conference");
      await room.locator(".record-toggle").click();
      const sheet = room.locator(".record-sheet");
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText("Ship a calm screen: Five second test (creation, Dec 16)");
      expect(await sheet.innerText()).not.toMatch(/creations\/|#|2026-/);
      await sheet.scrollIntoViewIfNeeded();
      await shoot(page, "phone-13-classroom-record");
      await talk.locator(".talk-top").click();
      await calm.locator('.step[data-done="yes"]').nth(1).click();
      await expect(calm.locator(".step-proof")).toContainText("Used a lesson on a real job");
      const model = room.locator(".desk-goal").filter({ hasText: "3D" });
      await model.locator('.step[data-done="yes"]').click();
      await expect(model.locator(".step-proof")).toContainText("Aced the role check");

      // Mello: the judge couldn't decide, and it was too soon anyway.
      await room.locator(".seat", { hasText: "Mello" }).click();
      await expect(room.locator(".desk-name")).toHaveText("Mello");
      await expect(room.locator('.piece[data-lit="unsure"]')).toHaveCount(2);
      await expect(room.locator(".tvn-why")).toHaveText("Judge couldn’t decide");
      await expect(room.locator(".tvn-soon")).toHaveText("Check back next week");
      await expect(room.locator(".trend")).toHaveText("not enough yet");
      await shoot(page, "phone-10-classroom-unsure");

      // Neo: new, and what earns the first level.
      await room.locator(".seat", { hasText: "Neo" }).click();
      await expect(room.locator(".desk-name")).toHaveText("Neo");
      await expect(room.locator(".desk-new")).toHaveText("New");
      await expect(room.locator(".desk-hint")).toHaveText("First level: use one lesson on a real job.");
      await expect(room.locator(".desk-goal, .trend, .tvn")).toHaveCount(0);
      await shoot(page, "phone-11-classroom-new");

      // No jargon: no paths, run ids, model names or file kinds.
      expect(await room.innerText()).not.toMatch(/creations\/|run-|jsonl|haiku|\bUSED\b|\.md\b|[0-9a-f]{8}/);
      await plainWords(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await backToList(page);
      await expect(page.locator("#app")).toHaveAttribute("data-view", "list");
    });

    test("the report card alert opens Home's classroom, cold or already open, never a chat called classroom", async ({ page }) => {
      const onClassroom = async () => {
        await expect(page).toHaveURL(`${hub.origin}${PAGE}`);
        await expect(chat(page).locator(".frame.classroom")).toBeVisible();
      };
      await pair(page);

      // Cold: the alert opens the street page "/" on #classroom (an alert from before this fix).
      await page.goto(`${hub.origin}/#classroom`);
      await onClassroom();

      // Home already open: the hash changes under it.
      await backToList(page);
      await page.evaluate(() => (location.hash = "classroom"));
      await onClassroom();

      // The street page already open: the hash changes under it.
      await page.goto(`${hub.origin}/`);
      await expect(page.locator(".house").first()).toBeVisible();
      await page.evaluate(() => (location.hash = "classroom"));
      await onClassroom();
    });
  });

  test("8am: nothing waiting, most of the crew away, one line and one button", async ({ page }) => {
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(page.locator("#hero-line")).toHaveAttribute("aria-label", /is on it\.$|All quiet\./);
    await expect(page.locator("#hero-go .go")).toHaveCount(1);
    // The hero button never repeats a list label.
    expect(await page.locator("#hero-go .go").innerText()).not.toMatch(/^(Crew chat|Say hi)/);
    await expect(buddy(page, "Sora")).toHaveAttribute("data-presence", "online");
    await expect(buddy(page, "Benjamin")).toContainText("brb, counting $90 across 1 lane");
    await expect(group(page, "away").locator(".group-title")).toContainText(/^Away \(\d+\/\d+\)$/);
    // Idle is folded by default and still shows who's in it.
    await expect(group(page, "idle").locator(".group-title")).toHaveAttribute("aria-expanded", "false");
    await expect(group(page, "idle").locator(".folded-faces .face").first()).toBeVisible();
    // Each member shows their clay bust, and it really loaded.
    const soraFace = buddy(page, "Sora").locator(".face-crop .picture");
    await expect(soraFace).toBeVisible();
    expect(await soraFace.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await plainWords(page);
    // Sora's working, so she idles at her spot on the floor, a full body from a real sheet.
    await expect(walker(page, "sora")).toHaveAttribute("data-anim", "idle");
    await expect(walker(page, "sora")).toHaveAttribute("data-role", "work");
    expect(await sheetLoaded(walker(page, "sora"))).toBe(true);
    await shoot(page, "phone-1-8am");

    // A tap on a fold opens it.
    await group(page, "idle").locator(".group-title").click();
    await expect(group(page, "idle").locator(".buddy").first()).toBeVisible();
    await group(page, "idle").locator(".group-title").click();
  });

  test("a level-up is revealed once, then the profile stands them tall", async ({ page }) => {
    await pair(page);
    // This phone last saw Sora with nothing.
    await page.addInitScript(() => {
      if (sessionStorage.getItem("primed") === null) {
        localStorage.setItem("home-seen-uses", JSON.stringify({ sora: { points: 0, level: 0 } }));
        localStorage.removeItem("home-revealed-uses");
        sessionStorage.setItem("primed", "yes");
      }
    });
    await page.goto(`${hub.origin}${PAGE}`);
    const reveal = page.locator(".reveal");
    await expect(reveal).toBeVisible();
    await expect(reveal.locator(".reveal-name")).toHaveText("Sora");
    await expect(reveal.locator(".reveal-plus")).toHaveText(/^\+\d+$/);
    await settled(reveal);
    await shoot(page, "phone-2-level-up");
    await reveal.getByRole("button", { name: "Nice" }).click();
    await expect(reveal).toHaveCount(0);
    await expect(page.locator("#hero-line")).toHaveAttribute("aria-label", /^Sora (hit level \d+|learned something)\.$/);
    await expect(buddy(page, "Sora").locator(".level-stamp.up")).toBeVisible();

    await page.locator("#hero-go .go").click();
    await expect(chat(page).locator(".stage-name")).toHaveText("Sora");
    await expect(chat(page).locator(".stage .level-stamp")).toHaveText(/^Level \d+$/);
    await expect(chat(page).locator(".stage .stat dt").first()).toHaveText("Lessons");
    await expect(chat(page).locator(".stage .standee .picture")).toBeVisible();
    await expect(chat(page)).toContainText(`Used on ${PHONE_PROJECT}: caught 2 jumpy screens`);
    await expect(chat(page).locator(".goal")).toContainText("Ship a calm screen");
    await shoot(page, "phone-3-profile");
    await backToList(page);
    await expect(buddy(page, "Sora").locator(".level-stamp.up")).toHaveCount(0);

    // Seen once: a reload doesn't reveal it again.
    await page.reload();
    await expect(buddy(page, "Sora")).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.locator(".reveal")).toHaveCount(0);

    // An empty record is one honest line, not bars of zeros.
    await group(page, "idle").locator(".group-title").click();
    await buddy(page, "Mars").click();
    await chat(page).getByRole("tab", { name: "Profile" }).click();
    await expect(chat(page).locator(".fresh")).toHaveText("Fresh. No lessons yet");
  });

  test("a profile shows the last three lessons, newest first, with dates", async ({ page }) => {
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    const reveal = page.locator(".reveal");
    if (await reveal.isVisible().catch(() => false)) await reveal.getByRole("button", { name: "Nice" }).click();
    await buddy(page, "Sora").click();
    await chat(page).getByRole("tab", { name: "Profile" }).click();
    const strip = chat(page).locator(".stage + .training");
    await expect(strip.locator("h3")).toHaveText("Learned lately");
    await expect(strip.locator(".face .picture")).toBeVisible();
    await expect(strip.locator(".lesson-topic")).toHaveText(["Quiet motion", "Five second test", "Contrast"]);
    await expect(strip.locator(".lesson-day").nth(1)).toHaveText("Dec 10");
    await expect(strip.locator(".lesson-day").nth(1)).toHaveAttribute("datetime", "2026-12-10");
    await expect(strip.locator(".lesson-said").first()).toHaveText("Show a screen for five seconds, then ask what it was for. What people remember is what the screen says.");
    await plainWords(page);
  });

  test("a member with no lessons gets no training strip, and the chat tab never carries one", async ({ page }) => {
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    const reveal = page.locator(".reveal");
    if (await reveal.isVisible().catch(() => false)) await reveal.getByRole("button", { name: "Nice" }).click();
    await group(page, "idle").locator(".group-title").click();
    for (const name of ["Mars", "Benjamin"]) {
      await buddy(page, name).click();
      await chat(page).getByRole("tab", { name: "Profile" }).click();
      await expect(chat(page).locator(".fresh")).toBeVisible();
      await expect(chat(page).locator(".training")).toHaveCount(0);
      await expect(chat(page)).not.toContainText("Learned lately");
      await backToList(page);
    }
    // Sora has lessons, but only her profile shows them.
    await buddy(page, "Sora").click();
    await chat(page).getByRole("tab", { name: "Chat" }).click();
    await expect(chat(page).locator(".training")).toHaveCount(0);
  });

  test("an ask and a yes arrive: IM, Undo, who's talking, the crew chat", async ({ page }) => {
    test.setTimeout(90_000);
    writeAsk(hub.root);
    await pair(page);
    const headers = { origin: hub.origin };
    await page.request.post(`${hub.origin}/api/report`, { data: { text: "The chat froze after a send", screen: "chat" }, headers });
    const sent = await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers });
    expect(await sent.json()).toMatchObject({ sent: true });
    await expect.poll(async () => (await (await page.request.get(`${hub.origin}/api/houses/${PHONE_PROJECT}`)).json()).approvals?.length ?? 0).toBe(1);
    await page.goto(`${hub.origin}${PAGE}`);

    // Mars needs you: his face is the button, in his own words, and the what stays behind the tap. Jig queues beside him.
    await expect(page.locator("#hero-line")).toHaveAttribute("aria-label", "Yo. Need you a sec.");
    await expect(page.locator("#hero-go .caller")).toHaveAttribute("aria-label", "Mars needs you");
    await expect(page.locator("#hero-go .caller-next")).toHaveAttribute("aria-label", "Jig needs you too");
    await expect(page.locator("#hero")).not.toContainText("Launch post");
    await expect(buddy(page, "Mars")).toHaveAttribute("data-presence", "needs");
    await expect(buddy(page, "Jig")).toContainText("Wants to read your plan");
    await expect(buddy(page, "C")).toContainText("brb, chasing 1 broken thing");
    await expect(group(page, "needs").locator(".group-title")).toContainText(/^Waiting on you \(2\/\d+\)$/);
    await plainWords(page);
    // Mars and Jig stand at the front mark and turn to you; the walkers are scenery, the face is the button.
    await expect(walker(page, "mars")).toHaveAttribute("data-anim", "arrive");
    await expect(walker(page, "jig")).toHaveAttribute("data-role", "front");
    expect(await walker(page, "mars").evaluate((element) => Number(element.dataset.x))).toBeLessThan(await walker(page, "jig").evaluate((element) => Number(element.dataset.x)));
    expect(await sheetLoaded(walker(page, "mars"))).toBe(true);
    await expect(page.locator("#hero .floor")).toHaveAttribute("aria-hidden", "true");
    await shoot(page, "phone-4-waiting");

    // Tapping Mars's face opens his IM; Mars stands over the chat.
    await page.locator("#hero-go .caller").click();
    await expect(chat(page)).toBeInViewport();
    await expect(chat(page).locator(".speaker")).toHaveAttribute("data-speaker", "mars");
    const ask = chat(page).locator(".ask");
    await expect(ask).toContainText("Launch post");
    await expect(ask.locator(".draft")).toHaveText("Kites are back for spring.");
    await ask.getByRole("radio", { name: "Change it" }).click();
    await ask.getByRole("textbox").fill("Say which day.");
    // The bust stays small: the ask, the answers and Send all fit on the first screen.
    await expect(ask.getByRole("button", { name: /^Send/ })).toBeInViewport();
    expect((await chat(page).locator(".speaker").boundingBox())!.height).toBeLessThan(844 * 0.25);
    await shoot(page, "phone-5-im");

    // Send waits a beat with Undo; Undo means nothing went.
    await ask.getByRole("button", { name: /^Send/ }).click();
    await ask.getByRole("button", { name: "Undo" }).click();
    await expect(ask.locator(".said")).toHaveText("Not sent.");
    await ask.getByRole("button", { name: /^Send/ }).click();
    await expect(ask.getByRole("button", { name: "Undo" })).toBeVisible();
    // The test hub's kite-shop has no answer door, so the hub's own words show and the ask stays open.
    await expect(ask.locator(".said")).toHaveText(`${PHONE_PROJECT} can't take answers from here yet.`, { timeout: 8000 });
    await expect(ask.getByRole("button", { name: /^Send/ })).toBeEnabled();
    await backToList(page);

    // Jig wants a yes to read the plan.
    await buddy(page, "Jig").click();
    await expect(chat(page).locator(".speaker")).toHaveAttribute("data-speaker", "jig");
    const yes = chat(page).locator(".ask");
    await yes.getByRole("radio", { name: "Allow" }).click();
    await yes.getByRole("button", { name: /^Send/ }).click();
    await expect(yes.locator(".system")).toHaveText("Jig can go ahead.", { timeout: 8000 });
    await backToList(page);

    // C's profile carries what broke.
    await buddy(page, "C").click();
    await chat(page).getByRole("tab", { name: "Profile" }).click();
    await expect(chat(page)).toContainText("The chat froze after a send");
    await backToList(page);

    // The crew chat: a message in; the fake crew only echoes, and an echo never shows.
    await page.locator(".buddy.room").click();
    // Nobody has spoken in the room yet, so the crew who are around stand together.
    await expect(chat(page).locator(".speaker")).toHaveAttribute("data-mode", "around");
    await expect(chat(page).locator(".speaker .speaker-bust").first()).toBeVisible();
    await chat(page).getByRole("textbox").fill("Nice work today");
    await chat(page).getByRole("button", { name: "Send" }).click();
    await expect(chat(page).locator(".bubble.me").last()).toHaveText("Nice work today");
    await expect.poll(async () => (await (await page.request.get(`${hub.origin}/api/hall`)).json()).turns.length, { timeout: 15_000 }).toBeGreaterThan(1);
    await expect(chat(page).locator(".bubble.them", { hasText: "You said" })).toHaveCount(0);
    await shoot(page, "phone-6-chat");
    await backToList(page);

    // Sound stays off until tapped on.
    const sound = page.locator("#sound");
    await expect(sound).toHaveAttribute("aria-pressed", "false");
    await sound.click();
    await expect(sound).toHaveAttribute("aria-pressed", "true");

    // Someone comes back with something: the door toast and their row lights up.
    const again = await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers });
    expect(await again.json()).toMatchObject({ sent: true });
    await expect(buddy(page, "Jig")).toHaveAttribute("data-glow", "yes", { timeout: 15_000 });
    await expect(page.locator("#toast")).toHaveText(/Jig sent you an IM$/);
    await plainWords(page);
  });

  test("a working member who needs you walks to the front mark, arrives, and freezes while the tab is hidden", async ({ page }) => {
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(buddy(page, "Sora")).toBeVisible();
    const seen = await page.evaluate(async (module) => {
      const { walkersOf } = await import(module);
      const walkers = walkersOf();
      walkers.root.id = "test-floor";
      walkers.root.style.width = "342px";
      document.body.append(walkers.root);
      walkers.update(new Map([["sora", { agent: "sora", presence: "online" }]]));
      const sora = walkers.root.querySelector(".walker") as HTMLElement;
      const named = () => sora.getAnimations() as CSSAnimation[];
      const before = [sora.dataset.anim, sora.dataset.x];
      walkers.update(new Map([["sora", { agent: "sora", presence: "needs" }]]), [{ from: "sora" }]);
      const walking = [sora.dataset.anim, sora.dataset.face, sora.dataset.x, named().map((animation) => animation.animationName).sort().join(",")];
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
      const paused = named().every((animation) => animation.playState === "paused");
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      named().find((animation) => animation.animationName === "walker-go")?.finish();
      await new Promise((done) => setTimeout(done, 50));
      return { before, walking, paused, after: [sora.dataset.anim, sora.dataset.face] };
    }, "/phone/versions/home/walkers.js");
    expect(seen.before).toEqual(["idle", String(342 - 96)]);
    expect(seen.walking).toEqual(["walk", "left", "0", "walker-go,walker-loop"]);
    expect(seen.paused).toBe(true);
    expect(seen.after).toEqual(["arrive", "front"]);
  });

  test("reduced motion keeps everything still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(buddy(page, "Sora")).toBeVisible();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    // The walkers hold a still frame: idle on its first, arrive on its last (facing you).
    await expect(walker(page, "sora")).toHaveCSS("background-position-x", "0px");
    await expect(walker(page, "mars")).toHaveCSS("background-position-x", `${-11 * 96}px`);
  });

  const running = (page: Page) => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running").map((animation) => (animation as CSSAnimation).animationName ?? animation.id ?? "js"));

  test("reduced motion: the level-up and the chats hold still too", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pair(page);
    await page.addInitScript(() => {
      if (sessionStorage.getItem("primed") === null) {
        localStorage.setItem("home-seen-uses", JSON.stringify({ sora: { points: 0, level: 0 } }));
        localStorage.removeItem("home-revealed-uses");
        sessionStorage.setItem("primed", "yes");
      }
    });
    await page.goto(`${hub.origin}${PAGE}`);
    const reveal = page.locator(".reveal");
    await expect(reveal).toBeVisible();
    await page.waitForTimeout(400);
    expect(await running(page)).toEqual([]);
    await reveal.getByRole("button", { name: "Nice" }).click();
    await expect(reveal).toHaveCount(0);
    expect(await running(page)).toEqual([]);

    // Mars's IM with the ask, then the crew chat with its earlier lines. Sending here would change the desktop test's last line.
    await buddy(page, "Mars").click();
    await expect(chat(page).locator(".ask")).toBeVisible();
    await page.waitForTimeout(400);
    expect(await running(page)).toEqual([]);
    await backToList(page);
    await page.locator(".buddy.room").click();
    await expect(chat(page).locator(".bubble.me").last()).toHaveText("Nice work today");
    await page.waitForTimeout(400);
    expect(await running(page)).toEqual([]);
  });

  test("the hero button never repeats a list row's words, whatever the hero is saying", async ({ page }) => {
    const rowWords = () => page.evaluate(() => [...document.querySelectorAll("#buddies .buddy, .buddy.room")].flatMap((row) => (row as HTMLElement).innerText.split("\n")).map((line) => line.trim().toLowerCase()).filter(Boolean));
    const heroKey = (page: Page) => page.locator("#hero-go .go, #hero-go .caller");
    const heroWords = async () => ((await heroKey(page).getAttribute("aria-label")) ?? (await heroKey(page).innerText())).trim().toLowerCase();
    await pair(page);
    // A level-up hero ("See Sora") and then the waiting hero (Mars's face).
    await page.addInitScript(() => {
      if (sessionStorage.getItem("primed") === null) {
        localStorage.setItem("home-seen-uses", JSON.stringify({ sora: { points: 0, level: 0 } }));
        localStorage.removeItem("home-revealed-uses");
        sessionStorage.setItem("primed", "yes");
      }
    });
    await page.goto(`${hub.origin}${PAGE}`);
    const reveal = page.locator(".reveal");
    await expect(reveal).toBeVisible();
    await reveal.getByRole("button", { name: "Nice" }).click();
    await expect(heroKey(page)).toHaveCount(1);
    const seen: string[] = [];
    for (let look = 0; look < 2; look += 1) {
      await group(page, "idle").locator(".group-title").click();
      const hero = await heroWords();
      seen.push(hero);
      expect(await rowWords()).not.toContain(hero);
      await page.reload();
      await expect(heroKey(page)).toHaveCount(1);
    }
    expect(seen.length).toBe(2);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the list sits beside an open window, Mars stands by the talk, nothing spills sideways", async ({ page }) => {
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(chat(page).locator(".ask")).toContainText("Launch post");
    const side = await page.locator(".side").boundingBox();
    const window = await chat(page).boundingBox();
    expect(side !== null && window !== null && side.x + side.width <= window.x).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(chat(page).locator(".speaker")).toHaveAttribute("data-speaker", "mars");
    await expect(chat(page).locator('.speaker-bust[data-agent="mars"] .picture')).toBeVisible();
    await shoot(page, "desktop-1-im");
    await page.locator(".buddy.room").click();
    await expect(chat(page).locator(".bubble.me").last()).toHaveText("Nice work today");
    await shoot(page, "desktop-2-chat");
    await buddy(page, "Sora").click();
    await chat(page).getByRole("tab", { name: "Profile" }).click();
    await expect(chat(page)).toContainText("Ship a calm screen");
    await shoot(page, "desktop-3-profile");
  });
});
