import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, PHONE_PROJECT, type BootedHub } from "../break-phone/boot";
import { RULE_CODE, wordsOnScreen } from "../plain-words";

// The Campfire version of the phone page (phone/versions/party/), on the real
// phone server over an invented hub: a quest with a plan and commits, crew
// school records, a money lane and a failed run for the workshop. The one thing
// the fake hub can't make is a project ask, so /api/asks is answered here.
// PARTY_SHOTS=<folder> saves the phone and desktop pictures.

const PAGE = "/phone/versions/party/index.html";
const PHONE = { width: 390, height: 844 };
const shots = process.env.PARTY_SHOTS;

const PLAN = `# Kite Shop

Goal: a stranger buys a kite on a phone in under a minute.

## Steps

### 1. Shop page
- **Status:** done

### 2. Cart
- **Status:** done

### 3. Checkout
- **Status:** current

### 4. Receipts
- **Status:** pending

### 5. Gift cards
- **Status:** pending
`;

const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join("\n") + "\n";
const task = (id: string, pass: boolean) => ({ id, pass, missed: [], said: "an answer" });
const side = (tasks: ReturnType<typeof task>[]) => ({ passed: tasks.filter((one) => one.pass).length, total: tasks.length, score: 0, tasks });

function git(folder: string, args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: folder, stdio: "ignore" });
}

function writeFixtures(root: string): void {
  const kite = join(root, "Projects", PHONE_PROJECT);
  writeFileSync(join(kite, "PLAN.md"), PLAN);
  git(kite, ["init", "-q"]);
  writeFileSync(join(kite, "log.txt"), "cart\n");
  git(kite, ["add", "-A"]);
  git(kite, ["commit", "-q", "-m", "Step 2: cart"]);

  const school = join(root, "data", "crew-school");
  const member = (name: string, files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(school, name, file, ".."), { recursive: true });
      writeFileSync(join(school, name, file), text);
    }
  };
  member("jig", {
    "learned.md": "## 2026-12-12 premortem\n\nAssume the plan already failed and list why.\n\n## 2026-12-13 outside-view\n\nSize a step by how long similar past steps took.\n\n## 2026-12-14 base rates\n\nStart from how often this kind of thing works.\n",
    "checks.jsonl": lines(
      { at: "2026-12-10T12:00:00Z", model: "haiku", checks: "v1", lessons: 0, ...side([task("wrong-order", true), task("ranked-risks", false)]), without: null, costUsd: 0.001 },
      { at: "2026-12-14T12:00:00Z", model: "haiku", checks: "v1", lessons: 3, ...side([task("wrong-order", true), task("ranked-risks", true)]), without: side([task("wrong-order", true), task("ranked-risks", false)]), costUsd: 0.001 },
    ),
  });
  member("maya", {
    "learned.md": "## 2026-12-15 source-checking\n\nLateral reading first.\n",
    "creations/source-checking/map.md": "# A map\n",
    "goals.json": JSON.stringify([{ goal: "Read one paper a day", kind: "my own growth", steps: 5, done: 2, updated: "2026-12-15" }]),
  });

  const money = join(root, "Projects", "money-crew", "lanes");
  mkdirSync(money, { recursive: true });
  writeFileSync(join(money, "stickers.md"), "# Sticker shop\n\nStatus: live\nSales: $40\nCosts: $15\n\n## To do\n\n- [ ] sora: draw three more designs\n- [ ] keani: pick the best one\n");

  writeFileSync(join(root, "data", "hub-events.jsonl"), lines({ at: new Date(Date.now() - 3600_000).toISOString(), kind: "run_finished", project: "agent-hub", job: "crew school", outcome: "failed", error: "The school run could not find its folder" }));
}

const ASK = {
  project: PHONE_PROJECT,
  askId: "line-1",
  from: "big-bro",
  type: "email",
  title: "Reply to the kite supplier",
  fullText: "Hi! Thanks for the samples. We'd like 40 red kites by Friday.",
  waitedMs: 20 * 60_000,
  isUrgent: false,
  choices: [
    { id: "approve", label: "Send it", words: "Send it", role: "go", needsNote: false },
    { id: "edit", label: "Change it", words: "Change it", role: "edit", needsNote: true },
    { id: "reject", label: "Don't send", words: "Don't send", role: "no", needsNote: true },
  ],
  redraft: null,
};

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["paper-boats"]);
  writeFixtures(hub.root);
});
test.afterAll(async () => hub?.close());

async function openCamp(page: Page, { asks = false, seen = null as object | null } = {}): Promise<{ answers: unknown[] }> {
  const answers: unknown[] = [];
  if (asks) {
    let waiting = true;
    await page.route("**/api/asks", (route) => route.fulfill({ json: { asks: waiting ? [ASK] : [] } }));
    await page.route("**/api/asks/answer", (route) => {
      answers.push(route.request().postDataJSON());
      waiting = false;
      return route.fulfill({ json: { outcome: "accepted", words: "Your answer reached the project.", sentBack: { to: "Big Bro", words: "", fromVersion: 1, toVersion: 2, sent: true } } });
    });
  }
  const paired = page.waitForResponse((response) => response.url().endsWith("/api/pair"));
  await page.goto(hub.pairLink);
  await paired;
  if (seen !== null) await page.evaluate((points) => localStorage.setItem("campfire-seen-points", JSON.stringify(points)), seen);
  await page.goto(hub.origin + PAGE);
  await expect(page.getByRole("button", { name: /^kite-shop quest, 2 of 5 stages/ })).toBeVisible();
  return { answers };
}

test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

test("camp: quests on the horizon, the evening report, a level-up from real records", async ({ page }) => {
  await openCamp(page, { seen: { jig: { points: 0, lessons: 0, made: 0, rules: 0, level: 1 } } });
  await expect(page.getByRole("button", { name: /^paper-boats quest/ })).toBeVisible();
  await expect(page.locator("#box")).toContainText("Jig grew since you last looked");
  await expect(page.locator("#box")).toContainText("The anvil's smoking");
  if (shots) {
    await page.screenshot({ path: join(shots, "phone-camp.png") });
    // A member now and then says one true thing: here, the lesson they're studying.
    await expect(page.locator("#chatter")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#chatter")).toHaveCSS("opacity", "1");
    await page.screenshot({ path: join(shots, "phone-chatter.png") });
  }
  await page.getByRole("button", { name: "Jig grew since you last looked" }).click();
  await expect(page.locator(".level-up")).toHaveText("LEVEL UP");
  await page.locator("#box .speaker-name").click();
  await expect(page.locator("#box")).toContainText("Level 1 → 2! +3 lessons.");
  if (shots) await page.screenshot({ path: join(shots, "phone-level-up.png") });
  await page.getByRole("button", { name: "Nice work" }).click();
  // Their sheet: the proof behind the level.
  await page.getByRole("button", { name: /Jig's sheet/ }).click();
  await expect(page.locator(".proof-line")).toHaveText("On their latest check: 2/2 with their lessons, 1/2 without.");
  await expect(page.locator(".flip")).toHaveText("Now passes: Ranks the risks with a cheap check each, after “premortem”.");
  if (shots) await page.screenshot({ path: join(shots, "phone-sheet.png"), fullPage: true });
  const words = await wordsOnScreen(page);
  expect(words.filter((piece) => RULE_CODE.test(piece))).toEqual([]);
});

test("an ask walks up to the fire, and a note goes back as a lesson", async ({ page }) => {
  const { answers } = await openCamp(page, { asks: true });
  await expect(page.locator("#box")).toContainText("Big Bro needs you. They're up front by the fire.");
  await page.getByRole("button", { name: "Big Bro needs you" }).click();
  await expect(page.locator("#box")).toContainText("Reply to the kite supplier");
  await page.locator("#box .speaker-name").click();
  if (shots) await page.screenshot({ path: join(shots, "phone-encounter.png") });
  await page.getByRole("button", { name: "Change it…" }).click();
  await page.getByRole("button", { name: "Hand over the note" }).click();
  await expect(page.locator(".said.bad")).toHaveText("Write the note first. It's how they learn.");
  await page.getByLabel("Your note").fill("Ask for 30, not 40.");
  await page.getByRole("button", { name: "Hand over the note" }).click();
  await expect(page.locator(".said.good")).toContainText("Big Bro takes your note and tucks it away to study.");
  expect(answers).toEqual([{ project: PHONE_PROJECT, askId: "line-1", choice: "edit", note: "Ask for 30, not 40." }]);
  await expect(page.getByRole("button", { name: "Big Bro needs you" })).toHaveCount(0);
});

test("send word to a quest; the crew member who needs a yes walks up; deny", async ({ page }) => {
  await openCamp(page);
  await page.getByRole("button", { name: /^kite-shop quest/ }).click();
  await expect(page.locator("#box")).toContainText("Building step 3, Checkout.");
  await expect(page.locator(".now")).toHaveText("Now: 3. Checkout");
  await page.getByLabel("Send word to the kite-shop crew").fill("read the plan");
  await page.getByRole("button", { name: "Say it" }).click();
  const jig = page.getByRole("button", { name: "Jig needs you" });
  await expect(jig).toBeVisible({ timeout: 15_000 });
  await jig.click();
  await expect(page.locator("#box")).toContainText("Jig wants to read your plan outside this project");
  await page.getByRole("button", { name: "Deny" }).click();
  await expect(page.locator(".said.good")).toHaveText("Denied. They'll find another way or ask you again.");
});

test("talk at the fire, the cart and the anvil", async ({ page }) => {
  await openCamp(page);
  await page.getByRole("button", { name: "The fire: talk to the whole party" }).click();
  await page.getByRole("textbox", { name: "Talk to the whole party" }).fill("good evening crew");
  await page.getByRole("button", { name: "Say it" }).click();
  await expect(page.locator(".exchange")).toContainText("You said: good evening crew", { timeout: 15_000 });
  await page.getByRole("button", { name: /^The money crew's cart/ }).click();
  await expect(page.locator(".lanes")).toContainText("Sticker shop");
  await expect(page.locator(".lanes")).toContainText("profit $25");
  await expect(page.locator(".lanes")).toContainText("1 to-do is yours.");
  await page.getByRole("button", { name: /^The workshop anvil, 1 broken/ }).click();
  await expect(page.locator(".repairs")).toContainText("could not find its folder");
  await expect(page.getByRole("button", { name: "Fix this" })).toBeVisible();
});

test("still with reduced motion, and fine at desktop width", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openCamp(page);
  // Lines show whole at once instead of typing out.
  await expect(page.locator("#box .line").first()).not.toHaveAttribute("data-typing", "yes");
  await page.setViewportSize({ width: 1280, height: 800 });
  const [stage, box] = await Promise.all([page.locator(".stage").boundingBox(), page.locator("#box").boundingBox()]);
  expect(box!.x).toBeGreaterThan(stage!.x + stage!.width - 1);
  if (shots) await page.screenshot({ path: join(shots, "desktop-camp.png") });
});

test("an unpaired phone is sent to the main hub to pair", async ({ page }) => {
  await page.goto(hub.origin + PAGE);
  await expect(page.locator("#box")).toContainText("This phone isn't paired yet.");
  await expect(page.getByRole("link", { name: "Open the main hub" })).toHaveAttribute("href", "/");
});
