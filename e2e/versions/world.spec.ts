import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHubStore } from "../../lib/store";
import { bootHub, PHONE_PROJECT, type BootedHub } from "../break-phone/boot";
import { RULE_CODE, wordsOnScreen } from "../plain-words";

// The Night Train version of the phone page (phone/versions/world/): the real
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

/** Lets the sheet slide and the visitor sit down before a picture. */
async function snap(page: Page, name: string): Promise<void> {
  if (!shoot) return;
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))));
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function plainWords(page: Page): Promise<void> {
  for (const words of await wordsOnScreen(page)) expect(words).not.toMatch(RULE_CODE);
}

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the crew comes to the table one at a time, and every answer can be undone first", async ({ page }) => {
    test.setTimeout(90_000);
    await board(page);
    const visit = page.locator(".visit");
    // The ask comes first: it needs an answer.
    await expect(visit.locator(".visit-title")).toHaveText("Kite club letter");
    await expect(visit.locator(".visit-name")).toContainText("Big Bro");
    await expect(visit.locator(".visit-body")).toContainText("The red kites are back on Friday.");
    await expect(page.locator(".visit-next canvas")).not.toHaveCount(0);
    await expect(page.locator("#passing")).toContainText(/Passing (kite-shop|moon-garden)/);
    await plainWords(page);
    await snap(page, "phone-ask");

    // Hold needs a note; it goes on the crew member's ticket.
    await visit.getByRole("button", { name: "Hold", exact: true }).tap();
    await expect(page.locator(".ticket-label")).toContainText("A note for Big Bro");
    await visit.getByRole("button", { name: "Hold with this note" }).tap();
    await expect(page.locator(".visit-said")).toHaveText("Write a note first. Nothing was sent.");
    await page.locator("#ticket-note").fill("Say which Friday.");
    await snap(page, "phone-ticket");
    await visit.getByRole("button", { name: "Hold with this note" }).tap();
    await expect(page.locator(".stamp-mark")).toHaveText("Hold");
    await visit.getByRole("button", { name: "Undo" }).tap();
    await expect(page.locator(".visit-said")).toHaveText("Not sent.");
    await expect(page.locator(".stamp-mark")).toHaveCount(0);

    // Later sends it to the back of the line; the reports sit down.
    await visit.getByRole("button", { name: "Later" }).tap();
    const titles: string[] = [];
    for (let seen = 0; seen < 6; seen += 1) {
      const title = (await visit.locator(".visit-title").textContent()) ?? "";
      if (title === "Kite club letter") break;
      titles.push(title);
      if (title === "Role check: 4/4") await expect(visit.locator(".visit-body")).toContainText("Without them: 2 of 4.");
      if (title === "Your note became a rule") await expect(visit.locator(".visit-body")).toContainText("Too long. Lead with the date.");
      if (title.startsWith("A clock parallel failed")) {
        await snap(page, "phone-fault");
        await visit.getByRole("button", { name: "Not now" }).tap();
      } else await visit.getByRole("button", { name: "Got it" }).tap();
    }
    expect(titles).toEqual(expect.arrayContaining(["Role check: 4/4", "Your note became a rule", "A clock parallel failed (kite)"]));
    await expect(visit.locator(".visit-title")).toHaveText("Kite club letter");

    // Read reports stay read after a reload; the ask is still waiting.
    await page.reload();
    await expect(visit.locator(".visit-title")).toHaveText("Kite club letter");
    await expect(page.locator(".visit-next")).toBeEmpty();
  });

  test("the board shows every line, the freight, the crew and the engine, and a line opens its talk", async ({ page }) => {
    test.setTimeout(90_000);
    await board(page);
    await page.getByRole("button", { name: "Board" }).tap();
    const sheet = page.locator("#board");
    await expect(sheet.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}: `) })).toBeVisible();
    await expect(sheet.getByRole("button", { name: new RegExp(`^${SECOND}: `) })).toBeVisible();
    await expect(sheet.locator(".board-row", { hasText: "Starter kit" })).toContainText("$90 profit");
    await expect(sheet.locator(".board-row", { hasText: "Jig" }).locator(".board-state")).toHaveAttribute("aria-label", "CHECK 4/4");
    await expect(sheet.locator(".board-row", { hasText: "Hub" }).locator(".board-state")).toHaveAttribute("aria-label", "1 FAULT");
    await plainWords(page);
    await snap(page, "phone-board");

    await sheet.getByRole("button", { name: new RegExp(`^${SECOND}: `) }).tap();
    const talk = page.locator("#talk");
    await expect(talk.locator(".talk-title")).toHaveText(SECOND);
    await talk.getByRole("textbox", { name: "Message" }).fill("hello train");
    await talk.getByRole("button", { name: "Send" }).tap();
    await expect(talk.locator(".bubble-crew").last()).toContainText("You said: hello train", { timeout: 20_000 });
    await snap(page, "phone-talk");
    await talk.getByRole("button", { name: "Done" }).tap();
    await expect(talk).toBeHidden();
  });

  test("a crew member asking to read mid-reply sits down with Allow and Deny", async ({ page }) => {
    test.setTimeout(90_000);
    await board(page);
    await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/send`, { data: { message: "read the plan" }, headers: { origin: hub.origin } });
    const visit = page.locator(".visit");
    await expect(visit.getByRole("button", { name: "Allow" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#passing")).toBeVisible();
    await snap(page, "phone-allow");
    await visit.getByRole("button", { name: "Allow" }).tap();
    await expect(page.locator(".visit-said")).toHaveText("Allowed. Sending in a moment.");
    // Sent only after the Undo beat.
    await expect(page.locator(".visit-said")).toHaveText(/^Allowed\. .+ carries on\.$/, { timeout: 10_000 });
    await expect.poll(async () => (await (await page.request.get(`${hub.origin}/api/houses/${PHONE_PROJECT}`)).json()).approvals.length).toBe(0);
  });

  test("a crew member at work sits in the corner of the car while their town is on the move", async ({ page }) => {
    test.setTimeout(90_000);
    await board(page);
    await page.request.post(`${hub.origin}/api/houses/${SECOND}/send`, { data: { message: "slow" }, headers: { origin: hub.origin } });
    await expect(page.locator("#car")).toHaveAttribute("aria-label", new RegExp(`is working on ${SECOND}\\.$`), { timeout: 20_000 });
    await page.getByRole("button", { name: "Board" }).tap();
    await expect(page.locator("#board").getByRole("button", { name: new RegExp(`^${SECOND}: `) }).locator(".board-state")).toHaveAttribute("aria-label", "ON THE MOVE");
    await page.getByRole("button", { name: "Done" }).tap();
    await snap(page, "phone-working");
    await page.request.post(`${hub.origin}/api/houses/${SECOND}/stop`, { headers: { origin: hub.origin } });
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 860 } });

  test("the car sits in the middle and the board slides in beside it", async ({ page }) => {
    await board(page);
    await expect(page.locator(".visit-title")).toHaveText("Kite club letter");
    const car = await page.locator(".car").boundingBox();
    expect(car!.width).toBeLessThanOrEqual(560);
    await snap(page, "desktop-ask");
    await page.getByRole("button", { name: "Board" }).click();
    await expect(page.locator(".board-panel")).toBeVisible();
    await snap(page, "desktop-board");
    await page.keyboard.press("Escape");
    await expect(page.locator("#board")).toBeHidden();
  });

  test("with reduced motion the car stands still and still shows everything", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await board(page);
    await expect(page.locator(".visit-title")).toHaveText("Kite club letter");
    const first = await page.locator(".car").screenshot();
    await page.waitForTimeout(700);
    expect((await page.locator(".car").screenshot()).equals(first)).toBe(true);
  });
});

test("an unpaired phone is asked for the pair code, not shown the train", async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator("#pair")).toBeVisible();
  await expect(page.locator("#pair-words")).toContainText("isn't on the train yet");
  await expect(page.locator("#ride")).toBeHidden();
  await page.close();
});
