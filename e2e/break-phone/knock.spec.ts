import { expect, test, type Locator, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "./boot";
import { house, mockHub, readOf } from "./mocked";

// Step 61f, part K: the crew knock on the glass, and the request card swipes.
// On the real hub:phone server with the fake claude; each test uses its own houses.
test.use(iPhone15);
// The big pop-up sits over the knockers and the road bar; popup.spec covers it.
test.beforeEach(async ({ page }) => page.addInitScript(() => sessionStorage.setItem("agent-hub-popup", "off")));

// The street holds six houses, so tests share them and each leaves its house resting (answered) for the next.
const ALLOW = "k-one";
const DENY = "k-two";
const SHORT = "k-one";
const LONG = "k-long";
const PAIR_A = "k-one";
const PAIR_B = "k-two";
const STILL = "k-three";
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub([ALLOW, DENY, LONG, STILL]);
});

/** Pairs the page and waits for the houses, so the cookie is set before the test's own requests. */
async function pair(page: Page): Promise<void> {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
}
test.afterAll(async () => hub?.close());

async function ask(page: Page, project: string, message = "read the plan"): Promise<void> {
  const answer = await page.request.post(`${hub.origin}/api/houses/${project}/send`, { data: { message }, headers: { origin: hub.origin } });
  expect(await answer.json()).toMatchObject({ sent: true });
  await expect.poll(async () => (await (await page.request.get(`${hub.origin}/api/houses/${project}`)).json()).approvals?.length ?? 0).toBe(1);
}

const knocker = (page: Page, project: string) => page.getByRole("button", { name: new RegExp(`is knocking: ${project} needs you$`) });

/** Drags the card sideways by `part` of its width from its middle, then lets go. */
async function swipe(page: Page, card: Locator, part: number): Promise<void> {
  const box = await card.boundingBox();
  if (box === null) throw new Error("the card has no box");
  const y = box.y + box.height * 0.3;
  const from = box.x + box.width / 2;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(from + (box.width * part) / 2, y, { steps: 5 });
  await page.mouse.move(from + box.width * part, y, { steps: 5 });
  await page.mouse.up();
}

test("a house that needs you brings its crew to the glass; tapping them opens the request; a swipe right allows it", async ({ page }) => {
  await pair(page);
  await ask(page, ALLOW);
  await page.reload();
  const crew = knocker(page, ALLOW);
  await expect(crew).toBeVisible();
  // Once it has walked up to the glass, its body is a big enough target.
  await expect.poll(async () => {
    const box = await crew.boundingBox();
    return Math.min(box?.width ?? 0, box?.height ?? 0);
  }).toBeGreaterThanOrEqual(44);
  await crew.tap();
  await expect(page.locator("#house-name")).toHaveText(ALLOW);
  const card = page.locator(".approval");
  await expect(card).toBeVisible();
  // The waiting house's own crew member steps aside in its chat: no knock button over the card.
  await expect(knocker(page, ALLOW)).toHaveCount(0);
  await swipe(page, card, 0.6);
  await expect(page.locator(".turn.agent").last()).toContainText("I read PLAN.md.");
  await expect(page.locator(".knocker:not([hidden])")).toHaveCount(0);
});

test("a swipe left denies, and the Allow and Deny buttons stay on the card", async ({ page }) => {
  await pair(page);
  await ask(page, DENY);
  await page.reload();
  await knocker(page, DENY).tap();
  const card = page.locator(".approval");
  await expect(card.getByRole("button", { name: "Allow" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Deny" })).toBeVisible();
  await swipe(page, card, -0.6);
  await expect(page.locator(".turn.agent").last()).toContainText("I couldn't read PLAN.md");
});

test("a short swipe springs back and answers nothing", async ({ page }) => {
  await pair(page);
  await ask(page, SHORT);
  await page.reload();
  await knocker(page, SHORT).tap();
  const card = page.locator(".approval");
  const answers: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/answer")) answers.push(request.url());
  });
  await swipe(page, card, 0.25);
  await page.waitForTimeout(600);
  expect(answers).toEqual([]);
  await expect(card).toBeVisible();
  expect(await card.evaluate((element) => element.style.transform)).toBe("");
  await card.getByRole("button", { name: "Deny" }).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("I couldn't read PLAN.md");
});

test("a swipe on a truncated request nobody opened springs back and says to open it", async ({ page }) => {
  await pair(page);
  await ask(page, LONG, "read the long plan");
  await page.reload();
  await knocker(page, LONG).tap();
  const card = page.locator(".approval");
  await expect(card.getByRole("button", { name: "Allow" })).toBeDisabled();
  await swipe(page, card, 0.7);
  await expect(page.locator("#said")).toHaveText("Open the whole request first.");
  await expect(card.getByRole("button", { name: "Allow" })).toBeDisabled();
  await card.getByRole("button", { name: "Deny" }).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("I couldn't read PLAN.md");
});

test("two waiting houses bring two crew to the glass, queued", async ({ page }) => {
  await pair(page);
  await ask(page, PAIR_A);
  await ask(page, PAIR_B);
  await page.reload();
  await expect(knocker(page, PAIR_A)).toBeVisible();
  await expect(knocker(page, PAIR_B)).toBeVisible();
  const slots = await page.locator(".knocker:not([hidden])").evaluateAll((boxes) => boxes.map((box) => (box as HTMLElement).dataset.slot).sort());
  expect(slots).toEqual(["0", "1"]);
  // Inside one waiting house, the other still knocks.
  await knocker(page, PAIR_A).tap();
  await expect(page.locator("#house-name")).toHaveText(PAIR_A);
  await expect(knocker(page, PAIR_B)).toBeVisible();
  for (const project of [PAIR_A, PAIR_B]) {
    const read = await (await page.request.get(`${hub.origin}/api/houses/${project}`)).json();
    await page.request.post(`${hub.origin}/api/houses/${project}/answer`, { data: { id: read.approvals[0].id, choice: "deny" }, headers: { origin: hub.origin } });
  }
  await expect(page.locator(".knocker:not([hidden])")).toHaveCount(0, { timeout: 8000 });
});

test("under reduced motion the crew stands still at the glass", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pair(page);
  await ask(page, STILL);
  await page.reload();
  await expect(knocker(page, STILL)).toBeVisible();
  await expect(page.locator("#knock")).toHaveAttribute("data-still", "yes");
  const picture = () => page.locator(".knocker canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());
  const first = await picture();
  await page.waitForTimeout(1500);
  expect(await picture()).toBe(first);
  expect(await page.locator("#home").evaluate((screen) => (screen as HTMLElement).style.translate)).toBe("");
  const read = await (await page.request.get(`${hub.origin}/api/houses/${STILL}`)).json();
  await page.request.post(`${hub.origin}/api/houses/${STILL}/answer`, { data: { id: read.approvals[0].id, choice: "deny" }, headers: { origin: hub.origin } });
});

test("a risky request ignores the swipe; only the held press allows it", async ({ page }) => {
  const posts: string[] = [];
  const asking = readOf("risky", { running: true, answering: { agent: "hexx", display: "Hexx" }, approvals: [{ id: "r1", words: "Hexx wants to run git push", risk: "risky", why: "It pushes to GitHub." }] });
  await mockHub(page, [house("risky", "needs-you")], { risky: asking }, (path) => {
    posts.push(path);
    return { sent: true, answered: true };
  });
  await page.goto(`${hub.origin}/`);
  await knocker(page, "risky").tap();
  const card = page.locator(".approval");
  await expect(card).toHaveAttribute("data-risk", "risky");
  await swipe(page, card, 0.8);
  await swipe(page, card, -0.8);
  await page.waitForTimeout(600);
  expect(posts.filter((path) => path.endsWith("/answer"))).toEqual([]);
  expect(await card.evaluate((element) => element.style.transform)).toBe("");
  await expect(card.getByRole("button", { name: "Hold to allow" })).toBeVisible();
});
