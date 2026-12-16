import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHubStore } from "../../lib/store";
import { bootHub, iPhone15, PHONE_PROJECT, REPO, type BootedHub } from "../break-phone/boot";

// The "wild" trial phone page (phone/versions/wild/): the crew's huddle. On the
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

const card = (page: Page) => page.locator("#stage .card");
const next = (page: Page) => page.locator("#nav").getByRole("button", { name: /^(Next|Done)$/ });

test.describe.configure({ mode: "serial" });

test.describe("phone", () => {
  test.use({ ...iPhone15, viewport: { width: 390, height: 844 } });

  test("a whole huddle: the rundown, an ask sent back with a note, a yes, the money, what broke, school, proof, then talk", async ({ page }) => {
    test.setTimeout(90_000);
    await pairAndAsk(page);
    await page.goto(`${hub.origin}${PAGE}`);

    // Big Bro opens with every project.
    await expect(card(page)).toHaveAttribute("data-kind", "open");
    await expect(card(page).locator(".who b")).toHaveText("Big Bro");
    await expect(card(page).locator(".project")).toHaveCount(2);
    await expect(page.locator(".seat[data-hand=yes]")).not.toHaveCount(0);
    await expect(page.locator(".seat[data-working=yes]")).toHaveCount(1);
    await shoot(page, "phone-1-rundown");
    await next(page).click();

    // Mars holds up the ask: EDIT wants a note, which goes back to Mars.
    await expect(card(page)).toHaveAttribute("data-kind", "ask");
    await expect(card(page).locator(".who b")).toHaveText("Mars");
    await expect(card(page).locator(".ask-text")).toHaveText("Kites are back for spring.");
    await card(page).getByRole("radio", { name: /EDIT/ }).click();
    await expect(card(page).locator(".note-hint")).toContainText("goes back to Mars");
    await card(page).locator("textarea").fill("Say which day.");
    await shoot(page, "phone-2-ask");
    await card(page).getByRole("button", { name: /^Send: EDIT/ }).click();
    await expect(card(page).locator(".said")).not.toHaveText(/Sending/);
    await expect(card(page).locator(".said")).not.toBeEmpty();

    // Whatever kite-shop's door said, the huddle moves on to the yes the crew wants.
    if ((await card(page).getAttribute("data-kind")) === "ask" && (await card(page).locator(".who b").textContent()) === "Mars") await next(page).click();
    await expect(card(page).locator(".tag")).toHaveText("Wants a yes");
    await card(page).getByRole("radio", { name: /Allow/ }).click();
    await card(page).getByRole("button", { name: "Send: Allow" }).click();
    await expect(card(page).locator(".said")).toContainText("can go ahead");

    // Then the rest of the deck, card by card, until the end.
    const seen: string[] = [];
    for (let turn = 0; turn < 12; turn += 1) {
      await expect(card(page)).toBeVisible();
      const kind = (await card(page).getAttribute("data-kind")) ?? "";
      if (seen.at(-1) !== kind || kind === "learned") seen.push(kind);
      if (kind === "money") {
        await expect(card(page)).toContainText("Starter kit");
        await expect(card(page)).toContainText("€90 profit");
        await shoot(page, "phone-3-money");
      }
      if (kind === "broken") await expect(card(page)).toContainText("The chat froze after a send");
      if (kind === "learned" && (await card(page).locator(".who b").textContent()) === "Sora") {
        await expect(card(page)).toContainText("caught 2 jumpy screens");
        await shoot(page, "phone-4-studied");
      }
      if (kind === "proof") await expect(card(page)).toContainText("1/2 without");
      if (kind === "close") break;
      await next(page).click();
    }
    expect(seen).toEqual(expect.arrayContaining(["money", "broken", "learned", "proof", "close"]));

    // Talk to the whole crew; the reply lands as a speech bubble.
    await card(page).getByRole("textbox").fill("Nice work today");
    await card(page).getByRole("button", { name: "Send" }).click();
    await expect(card(page).locator(".bubble")).toContainText("You said: Nice work today", { timeout: 15_000 });
    await shoot(page, "phone-5-close");
    await next(page).click();
    await expect(card(page)).toHaveAttribute("data-kind", "done");
    await expect(page.locator("#nav")).toContainText(/All caught up|new since/);

    // Plain words only: no ids or rule codes on screen (H12).
    const words = await page.locator("body").innerText();
    expect(words).not.toMatch(/wild-ask-1|[0-9a-f]{8}-[0-9a-f]{4}-|\bH\d{1,2}\b/);

    // The next open brings back only what's new: no rundown, at most the ask still waiting.
    await page.reload();
    await expect(card(page)).toBeVisible();
    await expect(card(page)).not.toHaveAttribute("data-kind", "open");

    // Anyone at the table opens their own card.
    await page.getByRole("button", { name: /^Sora, designer/ }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText("Quiet motion");
    await expect(sheet).toContainText(`Used on ${PHONE_PROJECT}: caught 2 jumpy screens`);
    await shoot(page, "phone-6-member");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });

  test("reduced motion keeps the table still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(card(page)).toBeVisible();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the table sits beside the card, nothing spills sideways", async ({ page }) => {
    await pair(page);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(card(page)).toHaveAttribute("data-kind", "open");
    const table = await page.locator(".scene").boundingBox();
    const stage = await page.locator("#stage").boundingBox();
    expect(table !== null && stage !== null && table.x + table.width <= stage.x).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await shoot(page, "desktop-1-rundown");
  });
});
