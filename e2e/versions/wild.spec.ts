import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHubStore } from "../../lib/store";
import { bootHub, iPhone15, PHONE_PROJECT, REPO, type BootedHub } from "../break-phone/boot";

test.skip(true, "Step 159: this old prototype page now lands on the stage; its files go in the delete step.");

// The "wild" trial phone page (phone/versions/wild/): the crew's buddy list. On the
// real hub:phone server with the fake claude and an invented hub: one project
// ask, one crew member wanting a yes, a money lane, a reported problem, two
// members' school logs and one role check. Every line here is made up and
// lives only in this test's own temp folder (H10).
// WILD_SHOTS=1 saves the screenshots into docs/references/swarm/wild/.

const PAGE = "/phone/versions/wild/index.html";
const SHOTS = join(REPO, "docs", "references", "swarm", "wild");
const MONEY_HOUSE = "money-crew";
const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";

let hub: BootedHub;

function writeMoney(): string {
  const folder = join(mkdtempSync(join(tmpdir(), "wild-money-")), MONEY_HOUSE);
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
    "learned.md": `# sora\n\n## ${today} Quiet motion\nTitle: Quiet motion\nSource: a book on motion design.\n`,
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
        id: "wild-ask-1",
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
  writeAsk(hub.root);
});
test.afterAll(async () => hub?.close());

/** Each test's browser is its own, so it pairs through the main page's link first. */
async function pair(page: Page): Promise<void> {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
}

/** Pairs through the main page's link, then knocks for a yes from the crew so the table has someone working. */
async function pairAndAsk(page: Page): Promise<void> {
  await pair(page);
  const headers = { origin: hub.origin };
  await page.request.post(`${hub.origin}/api/report`, { data: { text: "The chat froze after a send", screen: "chat" }, headers });
  const sent = await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers });
  expect(await sent.json()).toMatchObject({ sent: true });
  await expect.poll(async () => (await (await page.request.get(`${hub.origin}/api/houses/${PHONE_PROJECT}`)).json()).approvals?.length ?? 0).toBe(1);
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.WILD_SHOTS) return;
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const buddy = (page: Page, name: string) => page.locator("#buddies .buddy").filter({ has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) });
const chat = (page: Page) => page.locator("#window");
const backToList = (page: Page) => chat(page).getByRole("button", { name: "Back to the buddy list" }).click();

test.describe.configure({ mode: "serial" });

test.describe("phone", () => {
  test.use({ ...iPhone15, viewport: { width: 390, height: 844 } });

  test("the list, an IM answered with a note, a yes, a profile, then the crew chat", async ({ page }) => {
    test.setTimeout(90_000);
    await pairAndAsk(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Buddy List");

    // Presence from real data: waiting, online, away with a real away message.
    await expect(buddy(page, "Mars")).toHaveAttribute("data-presence", "needs");
    await expect(buddy(page, "Jig")).toHaveAttribute("data-presence", "needs");
    await expect(buddy(page, "Jig")).toContainText("Wants to read your plan");
    // Sora used a lesson minutes ago, so she counts as online.
    await expect(buddy(page, "Sora")).toHaveAttribute("data-presence", "online");
    // Her line is whichever she did last: the lesson she used or the card she made.
    await expect(buddy(page, "Sora")).toContainText(/Used Quiet motion on kite-shop|Made Calm card/);
    await expect(buddy(page, "Benjamin")).toContainText("brb, counting $90 across 1 lane");
    await expect(buddy(page, "C")).toContainText("brb, chasing 1 broken thing");
    await expect(page.locator(".idle-mark").first()).toBeVisible();
    await expect(page.locator(".next-card")).toContainText("Mars sent you an IM");
    await expect(page.locator("#wins")).toContainText("1 lesson used this week");
    await shoot(page, "phone-1-list");

    // The one next thing opens Mars's IM; the note goes back to Mars.
    await page.locator(".next-card").getByRole("button", { name: "Open" }).click();
    await expect(chat(page)).toBeInViewport();
    await expect(chat(page).locator(".liminal-line")).toContainText("Mars · ");
    const ask = chat(page).locator(".ask");
    await expect(ask).toContainText("Launch post");
    await expect(ask.locator(".draft")).toHaveText("Kites are back for spring.");
    await ask.getByRole("radio", { name: "Change it" }).click();
    await ask.getByRole("textbox").fill("Say which day.");
    await shoot(page, "phone-2-im");
    await ask.getByRole("button", { name: /^Send/ }).click();
    // The test hub's kite-shop has no answer door, so the hub's own words show and the ask stays open.
    await expect(ask.locator(".said")).toHaveText(`${PHONE_PROJECT} can't take answers from here yet.`);
    await expect(ask.getByRole("button", { name: /^Send/ })).toBeEnabled();
    await backToList(page);

    // Jig wants a yes to read the plan.
    await buddy(page, "Jig").click();
    const yes = chat(page).locator(".ask");
    await yes.getByRole("radio", { name: "Allow" }).click();
    await yes.getByRole("button", { name: /^Send/ }).click();
    await expect(yes.locator(".system")).toHaveText("Jig can go ahead.");
    await backToList(page);

    // Profiles hold what they learned, made and proved.
    await buddy(page, "Sora").click();
    await chat(page).getByRole("tab", { name: "Profile" }).click();
    await expect(chat(page)).toContainText("Quiet motion");
    await expect(chat(page)).toContainText(`Used on ${PHONE_PROJECT}: caught 2 jumpy screens`);
    await expect(chat(page).locator(".goal")).toContainText("Ship a calm screen");
    await shoot(page, "phone-3-profile");
    await backToList(page);
    await buddy(page, "Jig").click();
    await chat(page).getByRole("tab", { name: "Profile" }).click();
    await expect(chat(page)).toContainText("2 of 2 with lessons");
    await expect(chat(page)).toContainText("1 of 2 without them");
    await backToList(page);
    await buddy(page, "Benjamin").click();
    await chat(page).getByRole("tab", { name: "Profile" }).click();
    await expect(chat(page)).toContainText("Starter kit");
    await backToList(page);
    await buddy(page, "C").click();
    await chat(page).getByRole("tab", { name: "Profile" }).click();
    await expect(chat(page)).toContainText("The chat froze after a send");
    await backToList(page);

    // The crew chat: a message in, a real reply back.
    await page.locator(".buddy.room").click();
    await chat(page).getByRole("textbox").fill("Nice work today");
    await chat(page).getByRole("button", { name: "Send" }).click();
    await expect(chat(page).locator(".bubble.me").last()).toHaveText("Nice work today");
    // The fake crew only echoes; an echo isn't a reply, so it never shows.
    await expect.poll(async () => (await (await page.request.get(`${hub.origin}/api/hall`)).json()).turns.length, { timeout: 15_000 }).toBeGreaterThan(1);
    await expect(chat(page).locator(".bubble.them", { hasText: "You said" })).toHaveCount(0);
    await expect(page.locator(".buddy.room")).not.toContainText("You said");
    await shoot(page, "phone-4-chat");

    // Sound stays off until tapped on.
    await backToList(page);
    const sound = page.locator("#sound");
    await expect(sound).toHaveAttribute("aria-pressed", "false");
    await sound.click();
    await expect(sound).toHaveAttribute("aria-pressed", "true");

    // Someone comes back with something for Keani: their row lights up.
    const again = await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers: { origin: hub.origin } });
    expect(await again.json()).toMatchObject({ sent: true });
    await expect(buddy(page, "Jig")).toHaveAttribute("data-glow", "yes", { timeout: 15_000 });
    await expect(page.locator("#toast")).toHaveText("Jig sent you an IM");

    // Plain words only: no ids or rule codes on screen (H12).
    const words = await page.locator("body").innerText();
    expect(words).not.toMatch(/wild-ask-1|[0-9a-f]{8}-[0-9a-f]{4}-|\bH\d{1,2}\b|undefined|NaN|\[object/);
  });

  test("reduced motion keeps everything still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(buddy(page, "Sora")).toBeVisible();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the list sits beside an open window, nothing spills sideways", async ({ page }) => {
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    // Something still waits (Mars's ask has no door here), so that IM is open beside the list.
    await expect(chat(page).locator(".ask")).toContainText("Launch post");
    const list = await page.locator("#list").boundingBox();
    const window = await chat(page).boundingBox();
    expect(list !== null && window !== null && list.x + list.width <= window.x).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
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

