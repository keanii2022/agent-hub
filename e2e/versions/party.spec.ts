import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, PHONE_PROJECT, type BootedHub } from "../break-phone/boot";
import { RULE_CODE, wordsOnScreen } from "../plain-words";

test.skip(true, "Step 159: this old prototype page now lands on the stage; its files go in the delete step.");

// The Lobby version of the phone page (phone/versions/party/), on the real
// phone server over an invented hub: a quest with a plan and commits, crew
// school records, a money lane and a failed run for the workshop. The one thing
// the fake hub can't make is a project ask, so /api/asks is answered here.
// PARTY_SHOTS=<folder> saves the phone and desktop pictures.

const PAGE = "/phone/versions/party/index.html";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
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

async function openLobby(page: Page, { asks = false, seen = null as object | null } = {}): Promise<{ answers: unknown[] }> {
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
  if (seen !== null) await page.evaluate((points) => localStorage.setItem("lobby-seen-points", JSON.stringify(points)), seen);
  await page.goto(hub.origin + PAGE);
  await expect(page.getByRole("button", { name: /^kite-shop, 2 of 5 steps/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Jig, Skeptic/ })).toBeVisible();
  return { answers };
}

const play = (page: Page) => page.locator(".play-card");

/** Saves a picture once entrance animations have settled. */
async function shot(page: Page, name: string, fullPage = false): Promise<void> {
  if (!shots) return;
  await page.waitForTimeout(1300);
  await page.screenshot({ path: join(shots, name), fullPage });
}

test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

test("lobby: a level-up reveal, real away lines, honest stats, then the profile", async ({ page }) => {
  await openLobby(page, { seen: { jig: { points: 0, lessons: 0, made: 0, rules: 0, level: 1 } } });
  // Once per level-up: the card slides in with a stamp.
  await expect(page.locator(".reveal-stamp")).toHaveText("Level 2");
  await expect(page.locator(".reveal-plus")).toHaveText("+3");
  await shot(page, "phone-reveal.png");
  await page.getByRole("button", { name: "Nice" }).click();
  await expect(page.locator(".reveal")).toHaveCount(0);
  await expect(play(page).locator(".play-big")).toHaveText("Level up");
  await expect(play(page).locator(".play-sub")).toHaveText("Jig hit level 2");
  const jig = page.getByRole("button", { name: /^Jig, Skeptic, level 2, levelled up/ });
  await expect(jig).toHaveClass(/levelled/);
  await expect(jig.locator(".stat").filter({ hasText: "Lessons" }).locator(".stat-num")).toHaveText("3");
  await expect(jig.locator(".stat").filter({ hasText: "Check" }).locator(".stat-num")).toHaveText("2/2");
  await expect(page.getByRole("button", { name: /^Mars,/ }).locator(".fresh")).toHaveText("Fresh. No lessons yet");
  // Away lines from real records, and the pill counts who has something going on.
  await expect(page.getByRole("button", { name: /^Benjamin,/ }).locator(".card-status")).toHaveText("1 lane · $25 profit");
  await expect(page.getByRole("button", { name: /^Sora,/ }).locator(".card-status")).toHaveText("To do: draw three more designs");
  await expect(page.locator("#presence")).toHaveText("2 around");
  await expect(page.locator("#ticker")).toContainText("kite-shop · Step 2: cart");
  await expect(page.locator("#ticker")).not.toContainText("You said");
  await shot(page, "phone-lobby.png");
  await page.getByRole("button", { name: /^Meet Jig/ }).click();
  await expect(page.locator(".level-up")).toHaveText("Level up · 1 → 2");
  await expect(page.locator(".proof-big")).toHaveText("2/2");
  await expect(page.locator(".proof-edge")).toHaveText("▲1");
  await shot(page, "phone-profile.png");
  await page.getByText("What they learned · 3").click();
  await expect(page.locator(".flip")).toHaveText("Now passes: Ranks the risks with a cheap check each");
  const words = await wordsOnScreen(page);
  expect(words.filter((piece) => RULE_CODE.test(piece))).toEqual([]);
  await page.getByRole("button", { name: "Close" }).click();
  // Seen now: the ring goes, and the next need moves up: the broken school run.
  await expect(page.getByRole("button", { name: /^Jig,/ })).not.toHaveClass(/levelled/);
  await expect(play(page).locator(".play-big")).toHaveText("1 broke");
  await expect(page.getByRole("button", { name: /^Fix it/ })).toBeVisible();
});

test("a mission: change it, and the note shows as XP going to that member", async ({ page }) => {
  const { answers } = await openLobby(page, { asks: true });
  await expect(play(page).locator(".play-big")).toHaveText("1 waiting");
  await expect(play(page).locator(".play-sub")).toHaveText("Big Bro · Reply to the kite supplier");
  await expect(page.getByRole("button", { name: /^Big Bro, .*needs you/ })).toBeVisible();
  await page.getByRole("button", { name: /^Answer Big Bro/ }).click();
  await expect(page.locator(".mission-title")).toHaveText("Reply to the kite supplier");
  await expect(page.locator(".sheet .kicker").first()).toHaveText("Mission 1/1");
  await shot(page, "phone-mission.png");
  await page.getByRole("button", { name: "Change it" }).click();
  await page.getByRole("button", { name: "Send note" }).click();
  await expect(page.locator(".said.bad")).toHaveText("Write the note first.");
  await page.getByLabel("Your note").fill("Ask for 30, not 40.");
  await page.getByRole("button", { name: "Send note" }).click();
  await expect(page.locator(".xp-big")).toHaveText("+1 note");
  await expect(page.locator(".xp-to")).toHaveText("to Big Bro");
  expect(answers).toEqual([{ project: PHONE_PROJECT, askId: "line-1", choice: "edit", note: "Ask for 30, not 40." }]);
  await shot(page, "phone-xp.png");
  await page.getByRole("button", { name: "Back to lobby" }).click();
  await expect(play(page).locator(".play-big")).not.toHaveText("1 waiting");
});

test("send word to a quest; the yes it needs becomes a mission; deny", async ({ page }) => {
  await openLobby(page);
  await page.getByRole("button", { name: /^kite-shop, 2 of 5 steps/ }).click();
  await expect(page.locator(".where")).toHaveText("Building step 3, Checkout.");
  await expect(page.locator(".step-now")).toHaveText("3Checkout");
  await page.getByLabel("Send word to kite-shop").fill("read the plan");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(play(page).locator(".play-big")).toHaveText("1 waiting", { timeout: 15_000 });
  await page.getByRole("button", { name: /^Answer Jig/ }).click();
  await expect(page.locator(".mission-title")).toContainText("Jig wants to read your plan outside this project");
  await page.getByRole("button", { name: "Deny" }).click();
  await expect(page.locator(".stamp")).toHaveText("Done");
  await expect(page.locator(".result")).toHaveText("Denied. They'll find another way.");
});

test("message a member, then money and the workshop", async ({ page }) => {
  await openLobby(page);
  await page.getByRole("button", { name: /^Hexx,/ }).click();
  await page.getByRole("textbox", { name: "Message Hexx" }).fill("good evening crew");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".exchange")).toContainText("good evening crew", { timeout: 15_000 });
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: /^Money crew/ }).click();
  await expect(page.locator(".lanes")).toContainText("Sticker shop");
  await expect(page.locator(".lanes")).toContainText("$25 profit");
  await expect(page.locator(".lanes")).toContainText("1 to-do for you");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Workshop, 1 broken" }).click();
  await expect(page.locator(".repairs")).toContainText("could not find its folder");
  await expect(page.getByRole("button", { name: "Fix", exact: true })).toBeVisible();
});

test("still with reduced motion, and the squad beside the lobby on desktop", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openLobby(page);
  await expect(page.locator(".card .figure").first()).toHaveCSS("animation-name", "none");
  await page.setViewportSize(DESKTOP);
  const [lobbyPlay, squad] = await Promise.all([page.locator("#play").boundingBox(), page.locator("#squad").boundingBox()]);
  expect(squad!.x).toBeGreaterThan(lobbyPlay!.x + lobbyPlay!.width - 1);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await shot(page, "desktop-lobby.png");
  await page.getByRole("button", { name: /^Jig,/ }).click();
  await shot(page, "desktop-profile.png");
});

test("an unpaired phone is sent to the main hub to pair", async ({ page }) => {
  await page.goto(hub.origin + PAGE);
  await expect(page.locator(".gate")).toContainText("Not paired");
  await expect(page.getByRole("link", { name: "Open the main hub" })).toHaveAttribute("href", "/");
});
