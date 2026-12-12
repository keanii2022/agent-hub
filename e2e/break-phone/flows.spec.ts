import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, PHONE_PROJECT, type BootedHub } from "./boot";

// Step 61b: try to break the phone page's flows on the real hub:phone server
// with the fake claude. The street holds six houses, so tests share them and
// each leaves its house resting (stopped, answered) for the next.
test.use(iPhone15);

const ONE = "h-one";
const TWO = "h-two";
const EMPTY = "h-empty";
const DRAFT = "h-draft";
const ODD = "odd-50% #1?";
const HOUSES = [ONE, TWO, EMPTY, DRAFT, ODD];
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(HOUSES);
});
test.afterAll(async () => hub?.close());

const exactly = (words: string) => new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

/** A fresh load of a #house link: going from / to /#house on the same page is only a hash change. */
async function openByLink(page: Page, hash: string): Promise<void> {
  await page.goto("about:blank");
  await page.goto(`${hub.origin}/#${hash}`);
}

async function denyWhatsWaiting(page: Page, house: string): Promise<void> {
  const read = await (await page.request.get(`${hub.origin}/api/houses/${encodeURIComponent(house)}`)).json();
  for (const request of read.approvals ?? []) {
    await page.request.get(`${hub.origin}/api/houses/${encodeURIComponent(house)}/approvals/${request.id}`);
    await page.request.post(`${hub.origin}/api/houses/${encodeURIComponent(house)}/answer`, { data: { id: request.id, choice: "deny" }, headers: { origin: hub.origin } });
  }
}

async function openHouse(page: Page, house: string): Promise<void> {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await page.locator(".house", { has: page.locator(".name", { hasText: exactly(house) }) }).tap();
  await expect(page.locator("#house-name")).toHaveText(house);
}

function callsTo(house: string): number {
  const file = join(hub.root, "claude-home", "fake-calls.jsonl");
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8").trim().split("\n").filter((line) => line !== "" && JSON.parse(line).cwd.endsWith(`/${house}`)).length;
}

const MAC_ASLEEP = /^Mac not answering since \d{1,2}:\d\d.*, maybe asleep\.$/;
const field = (page: Page) => page.getByRole("textbox", { name: "Message to the crew" });
const sendButton = (page: Page) => page.getByRole("button", { name: "Send", exact: true });

test("double-tapping Send sends the message once", async ({ page }) => {
  await openHouse(page, ONE);
  const before = callsTo(ONE);
  await field(page).fill("only once please");
  await sendButton(page).dblclick();
  await expect(page.locator(".turn.agent").last()).toContainText("You said: only once please");
  await page.waitForTimeout(2500);
  await expect(page.locator(".turn.you")).toHaveCount(1);
  expect(callsTo(ONE)).toBe(before + 1);
});

test("double-tapping Allow answers once and the reply lands", async ({ page }) => {
  await openHouse(page, ONE);
  const answers: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/answer")) answers.push(request.url());
  });
  await field(page).fill("read the plan");
  await sendButton(page).tap();
  const allow = page.locator(".approval").getByRole("button", { name: "Allow" });
  await expect(allow).toBeVisible();
  await allow.dblclick();
  await expect(page.locator(".turn.agent").last()).toContainText("I read PLAN.md.");
  expect(answers).toHaveLength(1);
});

test("tapping Allow while a poll lands still answers and shows the reply", async ({ page }) => {
  await openHouse(page, ONE);
  await field(page).fill("read the plan");
  await sendButton(page).tap();
  const allow = page.locator(".approval").getByRole("button", { name: "Allow" });
  await expect(allow).toBeVisible();
  // A poll fired by "screen shown again" lands at the same moment as the tap.
  await Promise.all([page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))), allow.tap()]);
  await expect(page.locator(".turn.agent").last()).toContainText("I read PLAN.md.");
  await expect(page.locator(".approval")).toHaveCount(0);
});

test("going back mid-reply shows the house working, and coming back shows the reply still going", async ({ page }) => {
  await openHouse(page, TWO);
  await field(page).fill("slow one");
  await sendButton(page).tap();
  await expect(page.locator("#stop")).toBeVisible();
  await page.getByRole("button", { name: "Back to the houses" }).tap();
  const card = page.getByRole("button", { name: /^h-two: working/ });
  await expect(card).toBeVisible();
  await card.tap();
  await expect(page.locator("#stop")).toBeVisible();
  await expect(page.locator("#send")).toBeDisabled();
  await page.locator("#stop").tap();
  await expect(page.locator("#stop")).toBeHidden({ timeout: 10_000 });
});

test("opening a second house while the first is replying shows only the second house's chat", async ({ page }) => {
  await openHouse(page, TWO);
  await field(page).fill("slow first");
  await sendButton(page).tap();
  await expect(page.locator("#stop")).toBeVisible();
  await page.getByRole("button", { name: "Back to the houses" }).tap();
  await page.getByRole("button", { name: /^h-empty: / }).tap();
  await expect(page.locator("#house-name")).toHaveText(EMPTY);
  await page.waitForTimeout(2500);
  await expect(page.locator(".turn")).toHaveCount(0);
  await expect(page.locator("#stop")).toBeHidden();
  await expect(sendButton(page)).toBeEnabled();
  await field(page).fill("hello second");
  await sendButton(page).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("You said: hello second");
  await await openByLink(page, TWO);
  await page.locator("#stop").tap();
  await expect(page.locator("#stop")).toBeHidden({ timeout: 10_000 });
});

// Fixed in 61c. Was: the composer's text is shared by every house, so a draft typed for one house is still there (one tap from sent) in the next.
test("a half-typed draft doesn't follow you into another house", async ({ page }) => {
  await openHouse(page, DRAFT);
  await field(page).fill("delete the old branch in h-draft");
  await page.getByRole("button", { name: "Back to the houses" }).tap();
  await page.getByRole("button", { name: /^h-empty: / }).tap();
  await expect(page.locator("#house-name")).toHaveText(EMPTY);
  await expect(field(page)).toHaveValue("");
});

test("a house named with % # ? opens, sends and survives a reload", async ({ page }) => {
  await openHouse(page, ODD);
  await field(page).fill("hi odd");
  await sendButton(page).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("You said: hi odd");
  await page.reload();
  await expect(page.locator("#house-name")).toHaveText(ODD);
  await expect(page.locator(".turn.agent").last()).toContainText("You said: hi odd");
});

test("the screen hidden then shown again doesn't stack extra pollers", async ({ page }) => {
  await openHouse(page, ONE);
  const reads: number[] = [];
  page.on("request", (request) => {
    if (request.method() === "GET" && request.url().endsWith(`/api/houses/${ONE}`)) reads.push(Date.now());
  });
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    for (let at = 0; at < 5; at += 1) document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(300);
  const after = reads.length;
  await page.waitForTimeout(4200);
  // One chain polls every 2s: about two reads in 4.2s, not ten.
  expect(reads.length - after).toBeLessThanOrEqual(3);
  await field(page).fill("still alive");
  await sendButton(page).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("You said: still alive");
});

test("the server going away says so, and coming back clears it and works again", async ({ page }) => {
  test.setTimeout(60_000);
  await openHouse(page, ONE);
  await hub.stop();
  await expect(page.locator("#said")).toHaveText(MAC_ASLEEP, { timeout: 5000 });
  await field(page).fill("while away");
  await expect(sendButton(page)).toBeDisabled();
  await expect(field(page)).toHaveValue("while away");
  await hub.restart();
  await expect(page.locator("#said")).toHaveText("", { timeout: 6000 });
  await expect(sendButton(page)).toBeEnabled();
  await sendButton(page).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("You said: while away");
});

test("going offline on the street says so and recovers", async ({ page, context }) => {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await context.setOffline(true);
  await expect(page.locator("#home-said")).toHaveText(MAC_ASLEEP, { timeout: 9000 });
  await expect(page.locator("body")).toHaveAttribute("data-offline", "yes");
  await expect(page.locator(".house").first()).toBeVisible();
  expect(await page.locator(".house").first().evaluate((card) => getComputedStyle(card).filter)).toContain("grayscale");
  await context.setOffline(false);
  await expect(page.locator("#home-said")).toHaveText("", { timeout: 9000 });
  await expect(page.locator("body")).not.toHaveAttribute("data-offline", /./);
});

test("a truncated request keeps Allow locked until 'more' is opened, then allows", async ({ page }) => {
  await openHouse(page, ONE);
  await field(page).fill("read the long plan");
  await sendButton(page).tap();
  const card = page.locator(".approval");
  const allow = card.getByRole("button", { name: "Allow" });
  await expect(allow).toBeDisabled();
  await page.waitForTimeout(2500);
  await expect(allow).toBeDisabled();
  await allow.tap({ force: true });
  await expect(card).toBeVisible();
  const more = card.getByRole("button", { name: "Show the whole request" });
  await more.tap();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(card.locator("pre")).toContainText("PLAN.md");
  await expect(allow).toBeEnabled();
  // Closing "more" again and a poll landing don't relock or lose it.
  await more.tap();
  await page.waitForTimeout(2500);
  await expect(allow).toBeEnabled();
  await allow.tap();
  await expect(page.locator(".turn.agent").last()).toContainText("I read PLAN.md.");
});

test("the server refuses Allow on a truncated request nobody opened", async ({ page }) => {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await openByLink(page, encodeURIComponent(PHONE_PROJECT));
  await field(page).fill("read the long plan");
  await sendButton(page).tap();
  await expect(page.locator(".approval")).toBeVisible();
  const read = await (await page.request.get(`${hub.origin}/api/houses/${PHONE_PROJECT}`)).json();
  const answer = await page.request.post(`${hub.origin}/api/houses/${PHONE_PROJECT}/answer`, { data: { id: read.approvals[0].id, choice: "allow" }, headers: { origin: hub.origin } });
  expect(answer.status()).toBe(409);
  await page.locator(".approval").getByRole("button", { name: "Deny" }).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("I couldn't read PLAN.md");
});

// Fixed in 61c. Was: when Allow fails (network or server refusal), both buttons stay disabled for good: the next poll sees the same request and skips the redraw.
test("a failed Allow gives the buttons back so you can try again", async ({ page }) => {
  await openHouse(page, TWO);
  await field(page).fill("read the plan");
  await sendButton(page).tap();
  const allow = page.locator(".approval").getByRole("button", { name: "Allow" });
  await expect(allow).toBeVisible();
  await page.route("**/answer", (route) => route.abort(), { times: 1 });
  await allow.tap();
  try {
    await expect(allow).toBeEnabled({ timeout: 5000 });
  } finally {
    await denyWhatsWaiting(page, TWO);
  }
});

// Fixed in 61c. Was: the refusal for a stale card ("answered elsewhere") is wiped by the very next poll, so the owner never sees why it vanished.
test("tapping Allow on a card already answered elsewhere says why", async ({ page }) => {
  await openHouse(page, ONE);
  await field(page).fill("read the plan");
  await sendButton(page).tap();
  const allow = page.locator(".approval").getByRole("button", { name: "Allow" });
  await expect(allow).toBeVisible();
  let hold = true;
  const stale = await (await page.request.get(`${hub.origin}/api/houses/${ONE}`)).json();
  await page.route(`**/api/houses/${ONE}`, (route) => (hold && route.request().method() === "GET" ? route.fulfill({ json: stale }) : route.continue()));
  const answered = await page.request.post(`${hub.origin}/api/houses/${ONE}/answer`, { data: { id: stale.approvals[0].id, choice: "deny" }, headers: { origin: hub.origin } });
  expect((await answered.json()).answered).toBe(true);
  await page.waitForTimeout(2200);
  await expect(allow).toBeVisible();
  hold = false;
  const refusal = page.waitForResponse((response) => response.url().endsWith("/answer"));
  await allow.tap();
  const reason: string = (await (await refusal).json()).reason;
  expect(reason).toBeTruthy();
  await expect(page.locator(".approval")).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.locator("#said")).toContainText(reason);
});

test("a 401 after the token was rotated shows the re-pair screen, not a hang", async ({ page }) => {
  await openHouse(page, PHONE_PROJECT);
  const old = hub.pairLink;
  hub.rotateToken();
  await expect(page.locator("#pair")).toBeVisible({ timeout: 5000 });
  await expect(page.locator("#chat")).toBeHidden();
  await expect(page.locator("#pair-words")).toContainText("pair");
  // The old pair link is refused with a clear reason.
  await page.goto(old);
  await expect(page.locator("#pair-words")).toContainText("old or wrong");
});

// Fixed in 61c. Was: a link to a house that isn't on the street crashes showRead and claims "couldn't reach the hub" forever, instead of the server's reason.
test("opening a house that isn't on the street says so", async ({ page }) => {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await openByLink(page, "no-such-house");
  await expect(page.locator("#said")).toContainText("no house on the street", { timeout: 4000 });
});

// Fixed in 61c. Was: a malformed #hash (a lone %) throws in decodeURIComponent at start, leaving a blank page with every screen hidden.
test("a malformed #hash still shows a screen", async ({ page }) => {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await openByLink(page, "100%");
  await expect(page.locator("main.screen:not([hidden])")).toHaveCount(1, { timeout: 4000 });
});
