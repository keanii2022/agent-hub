import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHubStore } from "../../lib/store";
import { bootHub, iPhone15, PHONE_PROJECT, REPO, type BootedHub } from "../break-phone/boot";

// The "home" trial phone page (phone/versions/home/): Buddy List's bones,
// Lobby's level-ups and Afterglow's one line, in an empty mall at night. On
// the real hub:phone server with the fake claude and an invented hub. The
// first test is 8am: nothing waiting, most of the crew away. Then an ask and
// a yes arrive. Every line here is made up and lives only in this test's temp
// folder (H10). HOME_SHOTS=1 saves screenshots into docs/references/swarm/home/.

const PAGE = "/phone/versions/home/index.html";
const SHOTS = join(REPO, "docs", "references", "swarm", "home");
const BOT = join(REPO, "phone", "versions", "home");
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
    "used.jsonl": lines({ at, lesson: "Quiet motion", how: "Slowed the card animation.", project: PHONE_PROJECT, result: "caught 2 jumpy screens" }),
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
const plainWords = async (page: Page) => expect(await page.locator("body").innerText()).not.toMatch(/home-ask-1|[0-9a-f]{8}-[0-9a-f]{4}-|\bH\d{1,2}\b|undefined|NaN|\[object|\(0\//);

test.describe.configure({ mode: "serial" });

test("the bot's face screen corners match bot.json", () => {
  const json = JSON.parse(readFileSync(join(BOT, "bot.json"), "utf8"));
  const module = readFileSync(join(BOT, "bot-shape.js"), "utf8");
  const copied = JSON.parse(module.slice(module.indexOf("{"), module.lastIndexOf("}") + 1));
  expect(copied).toEqual(json);
});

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
    // The bot sits by the big line with Keani's own eyes on its screen.
    const bot = page.locator("#hero-bot .bot");
    await expect(bot).toHaveAttribute("data-placed", "yes");
    await expect(bot.locator(".eyes")).toHaveAttribute("data-who", "keani");
    const box = await bot.boundingBox();
    const screen = await bot.locator(".eyes").boundingBox();
    expect(box !== null && screen !== null && screen.x > box.x && screen.y > box.y && screen.x + screen.width < box.x + box.width && screen.y + screen.height < box.y + box.height).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await plainWords(page);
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
        localStorage.setItem("home-seen-points", JSON.stringify({ sora: { points: 0, level: 1 } }));
        localStorage.removeItem("home-revealed");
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

  test("an ask and a yes arrive: IM, Undo, the bot's eyes, the crew chat", async ({ page }) => {
    test.setTimeout(90_000);
    writeAsk(hub.root);
    await pair(page);
    const headers = { origin: hub.origin };
    await page.request.post(`${hub.origin}/api/report`, { data: { text: "The chat froze after a send", screen: "chat" }, headers });
    const sent = await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers });
    expect(await sent.json()).toMatchObject({ sent: true });
    await expect.poll(async () => (await (await page.request.get(`${hub.origin}/api/houses/${PHONE_PROJECT}`)).json()).approvals?.length ?? 0).toBe(1);
    await page.goto(`${hub.origin}${PAGE}`);

    await expect(page.locator("#hero-line")).toHaveAttribute("aria-label", "Two things need you.");
    await expect(buddy(page, "Mars")).toHaveAttribute("data-presence", "needs");
    await expect(buddy(page, "Jig")).toContainText("Wants to read your plan");
    await expect(buddy(page, "C")).toContainText("brb, chasing 1 broken thing");
    await expect(group(page, "needs").locator(".group-title")).toContainText(/^Waiting on you \(2\/\d+\)$/);
    await plainWords(page);
    await shoot(page, "phone-4-waiting");

    // The one button opens Mars's IM; the bot over the chat wears Mars's eyes.
    await page.locator("#hero-go .go").click();
    await expect(chat(page)).toBeInViewport();
    await expect(chat(page).locator(".chat-bot .eyes")).toHaveAttribute("data-who", "mars");
    const ask = chat(page).locator(".ask");
    await expect(ask).toContainText("Launch post");
    await expect(ask.locator(".draft")).toHaveText("Kites are back for spring.");
    await ask.getByRole("radio", { name: "Change it" }).click();
    await ask.getByRole("textbox").fill("Say which day.");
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
    await expect(chat(page).locator(".chat-bot .eyes")).toHaveAttribute("data-who", "jig");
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
    await expect(chat(page).locator(".chat-bot")).toBeVisible();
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

    // Someone comes back with something: the door toast, their row lights up, the small bot wears their eyes.
    const again = await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers });
    expect(await again.json()).toMatchObject({ sent: true });
    await expect(buddy(page, "Jig")).toHaveAttribute("data-glow", "yes", { timeout: 15_000 });
    await expect(page.locator("#toast")).toHaveText(/Jig sent you an IM$/);
    await expect(page.locator("#hero-bot .eyes")).toHaveAttribute("data-who", "jig");
    await plainWords(page);
  });

  test("reduced motion keeps everything still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(buddy(page, "Sora")).toBeVisible();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });

  const running = (page: Page) => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running").map((animation) => (animation as CSSAnimation).animationName ?? animation.id ?? "js"));

  test("reduced motion: the level-up and the chats hold still too", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pair(page);
    await page.addInitScript(() => {
      if (sessionStorage.getItem("primed") === null) {
        localStorage.setItem("home-seen-points", JSON.stringify({ sora: { points: 0, level: 1 } }));
        localStorage.removeItem("home-revealed");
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
    const heroWords = async () => (await page.locator("#hero-go .go").innerText()).trim().toLowerCase();
    await pair(page);
    // A level-up hero ("See Sora") and then the waiting hero ("Start with Mars").
    await page.addInitScript(() => {
      if (sessionStorage.getItem("primed") === null) {
        localStorage.setItem("home-seen-points", JSON.stringify({ sora: { points: 0, level: 1 } }));
        localStorage.removeItem("home-revealed");
        sessionStorage.setItem("primed", "yes");
      }
    });
    await page.goto(`${hub.origin}${PAGE}`);
    const reveal = page.locator(".reveal");
    await expect(reveal).toBeVisible();
    await reveal.getByRole("button", { name: "Nice" }).click();
    await expect(page.locator("#hero-go .go")).toHaveCount(1);
    const seen: string[] = [];
    for (let look = 0; look < 2; look += 1) {
      await group(page, "idle").locator(".group-title").click();
      const hero = await heroWords();
      seen.push(hero);
      expect(await rowWords()).not.toContain(hero);
      await page.reload();
      await expect(page.locator("#hero-go .go")).toHaveCount(1);
    }
    expect(seen.length).toBe(2);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the list sits beside an open window, the bot holds its screen, nothing spills sideways", async ({ page }) => {
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(chat(page).locator(".ask")).toContainText("Launch post");
    const side = await page.locator(".side").boundingBox();
    const window = await chat(page).boundingBox();
    expect(side !== null && window !== null && side.x + side.width <= window.x).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const bot = chat(page).locator(".chat-bot");
    await expect(bot).toHaveAttribute("data-placed", "yes");
    await expect(bot.locator(".eyes")).toHaveAttribute("data-who", "mars");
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
