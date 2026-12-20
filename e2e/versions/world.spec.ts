import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHubStore } from "../../lib/store";
import { bootHub, PHONE_PROJECT, type BootedHub } from "../break-phone/boot";
import { RULE_CODE, wordsOnScreen } from "../plain-words";

test.skip(true, "Step 159: this old prototype page now lands on the stage; its files go in the delete step.");

// The Afterglow version of the phone page (phone/versions/world/): the real
// phone server on an invented hub, with an invented ask in its record, an
// invented crew school, money crew and hub log, and the fake claude.
// WORLD_SHOTS=1 saves the pictures in docs/references/swarm/world/.

const PAGE = "/phone/versions/world/index.html";
const SECOND = "moon-garden";
const SHOTS = join(__dirname, "..", "..", "docs", "references", "swarm", "world");
const shoot = process.env.WORLD_SHOTS === "1";
const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";

let hub: BootedHub;
const moneyFolder = join(mkdtempSync(join(tmpdir(), "world-money-")), "money-crew");

function writeSchool(data: string): void {
  const school = join(data, "crew-school");
  const today = new Date().toISOString().slice(0, 10);
  const at = new Date().toISOString();
  const task = (id: string, pass: boolean) => ({ id, pass, missed: [], said: "An answer." });
  const side = (tasks: ReturnType<typeof task>[]) => ({ passed: tasks.filter((one) => one.pass).length, total: tasks.length, score: 0, tasks });
  const member = (agent: string, files: Record<string, string>) => {
    mkdirSync(join(school, agent), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(school, agent, file), text);
  };
  member("jig", {
    "learned.md": `## ${today} outside-view\n\nSize a step by how long similar past steps really took.\n`,
    "checks.jsonl": lines({
      at,
      model: "haiku",
      checks: "v1",
      lessons: 1,
      ...side([task("wrong-order", true), task("bad-math", true), task("ranked-risks", true), task("outside-view", true)]),
      without: side([task("wrong-order", true), task("bad-math", true), task("ranked-risks", false), task("outside-view", false)]),
      costUsd: 0.001,
    }),
  });
  member("big-bro", {
    "learned.md": `## ${today} Short emails that get answered\n\nAnswer first, then the ask.\n`,
    "candidates.md": "- Put the answer and the ask in the first two lines. (lesson: Short emails that get answered)\n",
    "feedback.jsonl": lines({ at, project: PHONE_PROJECT, title: "Reply to the kite club", stamp: "edit", note: "Too long. Lead with the date." }),
  });
  member("maya", { "learned.md": `## ${today} Lateral reading\n\nCheck who is behind a source before reading it.\n` });
  writeFileSync(join(school, "school.json"), JSON.stringify({ runs: 1, last: { maya: at } }));
  writeFileSync(
    join(data, "send-backs.jsonl"),
    lines({ at, kind: "sent_back", id: "s1", project: PHONE_PROJECT, request: "row-1", askLineId: "old", title: "Reply to the kite club", choice: "edit", stamp: "edit", note: "Too long. Lead with the date.", agent: "big-bro", to: "Big Bro", fromVersion: 1, toVersion: 2, outcome: "reworking" }),
  );
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  mkdirSync(join(moneyFolder, "lanes"), { recursive: true });
  writeFileSync(join(moneyFolder, "lanes", "kit.md"), "# Starter kit\n\nStatus: live\nLast moved: 2026-12-10T10:00:00Z\n\n## Numbers\nSales: 120\nCosts: 30\n\n## To do\n- [ ] keani: sign up\n- [ ] hexx: write the listing\n");
  process.env.HUB_MONEY_FOLDER = moneyFolder;
  hub = await bootHub([SECOND]);
  const data = join(hub.root, "data");
  const store = openHubStore(join(data, "hub.sqlite"));
  try {
    const refused = store
      .addLines([
        {
          project: PHONE_PROJECT,
          agent: "big-bro",
          request: "LETTER-1",
          step: "gate",
          status: "needs_human",
          what: "Send the kite club letter?",
          when: new Date().toISOString(),
          demo: false,
          id: "world-ask-1",
          choices: [
            { id: "approve", label: "Send" },
            { id: "reject", label: "Hold" },
          ],
          details: { title: "Kite club letter", draft: "Hi club,\n\nThe red kites are back on Friday.\n\nKite shop" },
        },
      ])
      .filter((result) => !result.ok);
    if (refused.length > 0) throw new Error(`The checker refused the test ask: ${JSON.stringify(refused)}`);
  } finally {
    store.close();
  }
  writeSchool(data);
  appendFileSync(join(data, "hub-log.jsonl"), `${JSON.stringify({ at: new Date(Date.now() - 3_600_000).toISOString(), kind: "run_finished", project: "kite", job: "clock parallel", outcome: "failed", error: "Error: spawn claude ENOENT" })}\n`);
});
test.afterAll(async () => hub?.close());

async function board(page: Page): Promise<void> {
  const token = hub.pairLink.split("#")[1];
  const paired = await page.request.post(`${hub.origin}/api/pair`, { data: { token }, headers: { origin: hub.origin } });
  expect(paired.ok()).toBe(true);
  await page.goto(`${hub.origin}${PAGE}`);
}

/** Lets the glass slide in and the chips arrive before a picture. */
async function snap(page: Page, name: string): Promise<void> {
  if (!shoot) return;
  // The glow breathes and chips drift forever, so only the one-off animations are waited for.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => null))));
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function plainWords(page: Page): Promise<void> {
  for (const words of await wordsOnScreen(page)) expect(words).not.toMatch(RULE_CODE);
}

const chip = (page: Page, words: string | RegExp) => page.locator("#chips .chip", { hasText: words });
// Chips drift forever, so they never hold still for Playwright's "stable" wait,
// and a tap at the spot it was a moment ago can land on the glow behind it.
const tapChip = (page: Page, words: string | RegExp) => chip(page, words).dispatchEvent("click");

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the glow says what wants a yes, wins float around it, and the glass sheet answers with an Undo beat", async ({ page }) => {
    test.setTimeout(90_000);
    await board(page);
    await expect(page.locator("#headline")).toHaveText("Big Bro needs your yes.");
    await expect(page.locator("#subline")).toHaveText(`Kite club letter · ${PHONE_PROJECT}`);
    await expect(page.locator("#glow-count")).toHaveText("1");
    await expect(chip(page, "Big Bro made your note a rule")).toBeVisible();
    await expect(chip(page, "Jig passed 4/4 checks")).toBeVisible();
    await plainWords(page);
    await snap(page, "phone-home");

    await page.getByRole("button", { name: "Take a look" }).tap();
    const yes = page.locator("#yes");
    const visit = yes.locator(".visit");
    await expect(visit.locator(".visit-title")).toHaveText("Kite club letter");
    await expect(visit.locator(".visit-name")).toContainText("Big Bro");
    await expect(visit.locator(".visit-body")).toContainText("The red kites are back on Friday.");
    await snap(page, "phone-yes");

    // Hold needs a note; the crew member learns from it.
    await visit.getByRole("button", { name: "Hold", exact: true }).tap();
    await expect(page.locator(".ticket-label")).toHaveText("A note for Big Bro. They learn from it.");
    await visit.getByRole("button", { name: "Hold with this note" }).tap();
    await expect(page.locator(".visit-said")).toHaveText("Write a note first. Nothing was sent.");
    await page.locator("#ticket-note").fill("Say which Friday.");
    await snap(page, "phone-note");
    await visit.getByRole("button", { name: "Hold with this note" }).tap();
    await expect(page.locator(".stamp-mark")).toBeVisible();
    await visit.getByRole("button", { name: "Undo" }).tap();
    await expect(page.locator(".visit-said")).toHaveText("Not sent.");
    await expect(page.locator(".stamp-mark")).toHaveCount(0);
    await yes.getByRole("button", { name: "Done" }).tap();
    await expect(yes).toBeHidden();

    // A chip opens its report; once read it floats away, and stays away after a reload.
    await tapChip(page, "Big Bro made your note a rule");
    await expect(visit.locator(".visit-title")).toHaveText("Your note became a rule");
    await expect(visit.locator(".visit-body")).toContainText("Too long. Lead with the date.");
    await visit.getByRole("button", { name: "Got it" }).tap();
    await yes.getByRole("button", { name: "Done" }).tap();
    await expect(chip(page, "Big Bro made your note a rule")).toHaveCount(0);
    await tapChip(page, /^Hub hiccup/);
    await expect(visit.locator(".visit-title")).toHaveText("A clock parallel failed (kite)");
    await visit.getByRole("button", { name: "Not now" }).tap();
    await yes.getByRole("button", { name: "Done" }).tap();
    await page.reload();
    await expect(page.locator("#headline")).toHaveText("Big Bro needs your yes.");
    await expect(chip(page, "Jig passed 4/4 checks")).toBeVisible();
    await expect(chip(page, "Big Bro made your note a rule")).toHaveCount(0);
    await expect(chip(page, /^Hub hiccup/)).toHaveCount(0);
  });

  test("places lists every project, the money and the hub, and a project opens its talk", async ({ page }) => {
    test.setTimeout(90_000);
    await board(page);
    await page.getByRole("button", { name: "Places" }).tap();
    const sheet = page.locator("#places");
    await expect(sheet.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}: `) })).toContainText("Needs you");
    await expect(sheet.getByRole("button", { name: new RegExp(`^${SECOND}: `) })).toBeVisible();
    await expect(sheet.locator(".place", { hasText: "Starter kit" })).toContainText("$90");
    await expect(sheet.locator(".place", { hasText: "hiccup" })).toContainText("1 hiccup");
    await plainWords(page);
    await snap(page, "phone-places");

    await sheet.getByRole("button", { name: new RegExp(`^${SECOND}: `) }).tap();
    const talk = page.locator("#talk");
    await expect(talk.locator(".glass-title")).toHaveText(SECOND);
    await talk.getByRole("textbox", { name: "Message" }).fill("hello there");
    await talk.getByRole("button", { name: "Send" }).tap();
    await expect(talk.locator(".bubble-crew").last()).toContainText("You said: hello there", { timeout: 20_000 });
    await snap(page, "phone-talk");
    await talk.getByRole("button", { name: "Done" }).tap();
    await expect(talk).toBeHidden();
  });

  test("a crew member asking to read mid-reply comes first, and the answer floats up as a chip", async ({ page }) => {
    test.setTimeout(90_000);
    await board(page);
    await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers: { origin: hub.origin } });
    await expect(page.locator("#headline")).toHaveText("Two things want your yes.", { timeout: 30_000 });
    await snap(page, "phone-two");
    await page.locator("#go").tap();
    const visit = page.locator("#yes .visit");
    await expect(visit.getByRole("button", { name: "Allow" })).toBeVisible();
    await snap(page, "phone-allow");
    await visit.getByRole("button", { name: "Allow" }).tap();
    await expect(page.locator(".visit-said")).toHaveText("Allowed. Sending in a moment.");
    // Sent only after the Undo beat.
    await expect(page.locator(".visit-said")).toHaveText(/^Allowed\. .+ carries on\.$/, { timeout: 10_000 });
    await expect.poll(async () => (await (await page.request.get(`${hub.origin}/api/houses/${PHONE_PROJECT}`)).json()).approvals.length).toBe(0);
    await expect(page.locator("#chips .chip-you")).toContainText("got your answer");
    await expect(visit.locator(".visit-title")).toHaveText("Kite club letter", { timeout: 10_000 });
  });

  test("whoever is working shows up online, the way a buddy list does", async ({ page }) => {
    test.setTimeout(90_000);
    await board(page);
    await page.request.post(`${hub.origin}/api/houses/${SECOND}/send`, { data: { message: "slow" }, headers: { origin: hub.origin } });
    await expect(page.locator("#online-words")).toHaveText("1 on now", { timeout: 20_000 });
    // Seen go from away to on while the page is open, they sign on with a chip, the way a buddy list chimes.
    await expect(chip(page, `signed on · ${SECOND}`)).toBeVisible();
    await page.locator("#crew-open").tap();
    const crew = page.locator("#crew");
    await expect(crew.locator(".places-heading").first()).toHaveText("On now");
    await expect(crew.locator('.buddy[data-online="yes"]')).toHaveCount(1);
    await expect(crew.locator('.buddy[data-online="yes"]')).toContainText(`On ${SECOND}`);
    await expect(crew.locator(".buddy", { hasText: "Jig" }).locator(".buddy-score")).toHaveText("4/4");
    await snap(page, "phone-crew");
    await crew.getByRole("button", { name: "Done" }).tap();
    await snap(page, "phone-working");
    await page.request.post(`${hub.origin}/api/houses/${SECOND}/stop`, { headers: { origin: hub.origin } });
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the glow sits in the middle and glass slides in from the right", async ({ page }) => {
    await board(page);
    await expect(page.locator("#headline")).toHaveText("Big Bro needs your yes.");
    await snap(page, "desktop-home");
    await page.getByRole("button", { name: "Places" }).click();
    const panel = page.locator("#places .glass-panel");
    await expect(panel).toBeVisible();
    expect((await panel.boundingBox())!.x).toBeGreaterThan(900);
    await snap(page, "desktop-places");
    await page.keyboard.press("Escape");
    await expect(page.locator("#places")).toBeHidden();
    await page.getByRole("button", { name: "Take a look" }).click();
    await expect(page.locator("#yes .visit-title")).toHaveText("Kite club letter");
    await snap(page, "desktop-yes");
  });

  test("with reduced motion the hallway stands still and still shows everything", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await board(page);
    await expect(page.locator("#headline")).toHaveText("Big Bro needs your yes.");
    await page.waitForTimeout(300);
    const first = await page.locator("#space").screenshot();
    await page.waitForTimeout(700);
    expect((await page.locator("#space").screenshot()).equals(first)).toBe(true);
  });
});

test("an unpaired phone is asked for the pair code, not shown the crew", async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator("#pair")).toBeVisible();
  await expect(page.locator("#pair-words")).toContainText("6-digit code");
  await expect(page.locator("#home")).toBeHidden();
  await page.close();
});
