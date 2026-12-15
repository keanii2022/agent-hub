import { expect, test, type Locator, type Page } from "@playwright/test";
import { bootHub, iPhone15, iPhone15Landscape, type BootedHub } from "./boot";
import { expectNoSidewaysOverflow, house, mockHub, readOf, type Approval } from "./mocked";

// Step 61i: red team on the phone hub's behaviour: the knock, the swipe, the pixel
// headings, and the page around them. Five were real bugs, fixed in Step 61j; the
// rest are guards that held.
test.use(iPhone15);
// The big pop-up sits over the knockers and the road bar; popup.spec covers it.
test.beforeEach(async ({ page }) => page.addInitScript(() => sessionStorage.setItem("agent-hub-popup", "off")));

let hub: BootedHub;
const REAL = ["rt-one", "rt-two", "rt-three"];
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(REAL);
});
test.afterAll(async () => hub?.close());

type Posted = { path: string; body: unknown };

/** A mocked hub whose houses and reads the test can change between polls. */
async function liveMock(page: Page, houses: ReturnType<typeof house>[], reads: Record<string, ReturnType<typeof readOf>>, reply: (path: string) => unknown = () => ({ sent: true, answered: true })) {
  const posts: Posted[] = [];
  await mockHub(page, houses, reads, (path, body) => {
    // mockHub sends deep GETs (the last-run read) here with a null body, and every tap posts to the owner's
    // tap log (step 113); neither answers anything, so only real answers and sends are kept.
    if (path.endsWith("/run")) return { picture: null, words: null };
    if (body === null || path === "/api/taps") return reply(path);
    posts.push({ path, body });
    return reply(path);
  });
  return posts;
}

const answers = (posts: Posted[]) => posts.filter((post) => post.path.endsWith("/answer"));
const knocker = (page: Page, project: string) => page.getByRole("button", { name: new RegExp(`is knocking: ${project.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} needs you$`) });
const asking = (id: string, more: Partial<Approval> = {}): Approval => ({ id, words: "Hexx wants to read PLAN.md", risk: "read", ...more });
type Read = ReturnType<typeof readOf> & { othersNeedYou?: string[] };
const waitingRead = (project: string, approvals: Approval[], others: string[] = []): Read =>
  readOf(project, { running: true, answering: { agent: "hexx", display: "Hexx" }, approvals, othersNeedYou: others });

async function centreOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("no box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Drags from the card's middle through `path` (parts of its width), then lets go. */
async function drag(page: Page, card: Locator, path: number[], { release = true } = {}): Promise<void> {
  const box = await card.boundingBox();
  if (box === null) throw new Error("the card has no box");
  const y = box.y + box.height * 0.3;
  const from = box.x + box.width / 2;
  await page.mouse.move(from, y);
  await page.mouse.down();
  for (const part of path) await page.mouse.move(from + box.width * part, y, { steps: 4 });
  if (release) await page.mouse.up();
}

/** What the finger really lands on at the middle of `locator`. */
const hitAt = (page: Page, point: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return hit === null ? "nothing" : `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}${hit.closest(".knocker") ? " in .knocker" : ""}|${hit.closest("button")?.textContent?.trim() ?? ""}`;
  }, point);

// ---- rapid taps

test("a triple tap on Allow sends one answer, for the id on the card", async ({ page }) => {
  const reads = { solo: waitingRead("solo", [asking("a1")]) };
  const posts = await liveMock(page, [house("solo", "needs-you")], reads);
  await page.goto(`${hub.origin}/#solo`);
  const allow = page.locator(".approval").getByRole("button", { name: "Allow" });
  const at = await centreOf(allow);
  for (let tap = 0; tap < 3; tap += 1) await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(400);
  expect(answers(posts).map((post) => post.body)).toEqual([{ id: "a1", choice: "allow" }]);
});

test("Deny then Allow tapped in a burst sends only the Deny", async ({ page }) => {
  const reads = { solo: waitingRead("solo", [asking("d1")]) };
  const posts = await liveMock(page, [house("solo", "needs-you")], reads);
  await page.goto(`${hub.origin}/#solo`);
  const card = page.locator(".approval");
  const deny = await centreOf(card.getByRole("button", { name: "Deny" }));
  const allow = await centreOf(card.getByRole("button", { name: "Allow" }));
  await page.mouse.click(deny.x, deny.y);
  await page.mouse.click(deny.x, deny.y);
  await page.mouse.click(allow.x, allow.y);
  await page.waitForTimeout(400);
  expect(answers(posts).map((post) => post.body)).toEqual([{ id: "d1", choice: "deny" }]);
});

test("a triple tap on a knocker opens its house once: one Back reaches the street", async ({ page }) => {
  const reads = { knocky: waitingRead("knocky", [asking("k1")]) };
  await liveMock(page, [house("knocky", "needs-you"), house("calm")], reads);
  await page.goto(`${hub.origin}/`);
  const crew = knocker(page, "knocky");
  await expect(crew).toBeVisible();
  await page.waitForTimeout(1000);
  const at = await centreOf(crew);
  const before = await page.evaluate(() => history.length);
  for (let tap = 0; tap < 3; tap += 1) await page.mouse.click(at.x, at.y);
  await expect(page.locator("#house-name")).toHaveText("knocky");
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
  await page.getByRole("button", { name: "Back to the houses" }).click();
  await expect(page.locator("#home")).toBeVisible();
});

test("a double tap on a house or the road bar answers nothing in the chat it opens", async ({ page }) => {
  const reads = { needy: waitingRead("needy", [asking("n1")]) };
  const posts = await liveMock(page, [house("needy", "needs-you"), house("calm"), house("other")], reads);
  await page.goto(`${hub.origin}/`);
  for (const target of [page.locator(".house").first(), page.locator("#road")]) {
    await expect(target).toBeVisible();
    await page.waitForTimeout(300);
    const at = await centreOf(target);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(120);
    await page.mouse.click(at.x, at.y);
    await expect(page.locator("#house-name")).toHaveText("needy");
    await page.waitForTimeout(300);
    expect(posts).toEqual([]);
    await page.getByRole("button", { name: "Back to the houses" }).click();
  }
});

// ---- the swipe, half done

test("a swipe dragged past Allow and back to the middle answers nothing", async ({ page }) => {
  const posts = await liveMock(page, [house("solo", "needs-you")], { solo: waitingRead("solo", [asking("s1")]) });
  await page.goto(`${hub.origin}/#solo`);
  const card = page.locator(".approval");
  await drag(page, card, [0.3, 0.7, 0.3, 0]);
  await page.waitForTimeout(400);
  expect(answers(posts)).toEqual([]);
  await expect(card.getByRole("button", { name: "Allow" })).toBeEnabled();
  expect(await card.evaluate((element) => element.style.transform)).toBe("");
});

test("a swipe cancelled by the system (pointercancel) springs back and answers nothing, even when let go far right", async ({ page }) => {
  const posts = await liveMock(page, [house("solo", "needs-you")], { solo: waitingRead("solo", [asking("s2")]) });
  await page.goto(`${hub.origin}/#solo`);
  const card = page.locator(".approval");
  await drag(page, card, [0.3], { release: false });
  await card.dispatchEvent("pointercancel", { pointerId: 1 });
  const box = await card.boundingBox();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 1.2, (box?.y ?? 0) + 10, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  expect(answers(posts)).toEqual([]);
  expect(await card.evaluate((element) => element.style.transform)).toBe("");
});

test("a swipe dragged off the screen's edge answers once, with the card's id", async ({ page }) => {
  const posts = await liveMock(page, [house("solo", "needs-you")], { solo: waitingRead("solo", [asking("s3")]) });
  await page.goto(`${hub.origin}/#solo`);
  const card = page.locator(".approval");
  await drag(page, card, [-0.4, -1.5, -3]);
  await expect.poll(() => answers(posts).length).toBe(1);
  expect(answers(posts)[0].body).toEqual({ id: "s3", choice: "deny" });
});

test("a request replaced by a new one mid-swipe: letting go answers neither", async ({ page }) => {
  const reads = { solo: waitingRead("solo", [asking("old")]) };
  const posts = await liveMock(page, [house("solo", "needs-you")], reads);
  await page.goto(`${hub.origin}/#solo`);
  const card = page.locator(".approval");
  await drag(page, card, [0.3], { release: false });
  // Answered on the desktop, and the crew asks something new before the finger lifts.
  reads.solo.approvals = [asking("new", { words: "Hexx wants to read SECRET.md" })];
  await expect(page.locator(".approval")).toHaveAttribute("aria-label", "Hexx wants to read SECRET.md", { timeout: 5000 });
  const box = await page.locator(".approval").boundingBox();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 1.1, (box?.y ?? 0) + 10, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  expect(answers(posts)).toEqual([]);
});

test("a swipe let go after Back took you to the street sends no answer", async ({ page }) => {
  const posts = await liveMock(page, [house("solo", "needs-you"), house("calm")], { solo: waitingRead("solo", [asking("b1")]) });
  await page.goto(`${hub.origin}/`);
  await page.locator(".house").first().click();
  const card = page.locator(".approval");
  await drag(page, card, [0.3], { release: false });
  await page.evaluate(() => history.back());
  await expect(page.locator("#home")).toBeVisible();
  await page.mouse.move(380, 400, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  expect(answers(posts)).toEqual([]);
});

// ---- many houses, and knockers coming and going

test("five houses needing you: four at the glass, all on screen at 375x667, and the fifth steps up when one is answered", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const names = ["h1", "h2", "h3", "h4", "h5"];
  const houses = names.map((name) => house(name, "needs-you"));
  await liveMock(page, houses, {});
  await page.goto(`${hub.origin}/`);
  await expect(page.locator(".knocker:not([hidden])")).toHaveCount(4);
  await page.waitForTimeout(1200);
  for (const box of await page.locator(".knocker:not([hidden]) button:not([disabled])").all()) {
    const at = await box.boundingBox();
    expect(at).not.toBeNull();
    expect(at!.x).toBeGreaterThanOrEqual(0);
    expect(at!.x + at!.width).toBeLessThanOrEqual(375.5);
    expect(at!.y).toBeGreaterThanOrEqual(0);
  }
  await expectNoSidewaysOverflow(page);
  const hiddenOne = await page.locator(".knocker[hidden]").getAttribute("data-project");
  houses[0].light = "idle";
  await expect(knocker(page, "h1")).toHaveCount(0, { timeout: 9000 });
  await expect(page.locator(".knocker:not([hidden])")).toHaveCount(4);
  if (hiddenOne !== null) await expect(knocker(page, hiddenOne)).toBeVisible();
});

test("knockers arriving and leaving mid-swipe don't move or answer the card", async ({ page }) => {
  const reads = { mine: waitingRead("mine", [asking("m1")], ["y1"]) };
  const posts = await liveMock(page, [house("mine", "needs-you"), house("y1", "needs-you"), house("y2", "needs-you"), house("y3", "needs-you")], reads);
  await page.goto(`${hub.origin}/#mine`);
  const card = page.locator(".approval");
  await expect(knocker(page, "y1")).toBeVisible();
  await drag(page, card, [0.2], { release: false });
  reads.mine.othersNeedYou = ["y1", "y2", "y3"];
  await expect(knocker(page, "y3")).toBeVisible({ timeout: 5000 });
  reads.mine.othersNeedYou = [];
  await expect(page.locator(".knocker:not([hidden]):not([data-aside='yes'])")).toHaveCount(0, { timeout: 5000 });
  const box = await card.boundingBox();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 1.1, (box?.y ?? 0) + 10, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => answers(posts).map((post) => post.body)).toEqual([{ id: "m1", choice: "allow" }]);
  expect(answers(posts)[0].path).toBe("/api/houses/mine/answer");
});

// ---- answered on the desktop

test("answered on the desktop while the street shows the knocker: the knocker leaves by the next poll", async ({ page }) => {
  const houses = [house("desk", "needs-you"), house("calm")];
  await liveMock(page, houses, {});
  await page.goto(`${hub.origin}/`);
  await expect(knocker(page, "desk")).toBeVisible();
  houses[0].light = "working";
  await expect(page.locator(".knocker")).toHaveCount(0, { timeout: 8000 });
  await expect(page.locator("#road")).toBeDisabled();
});

test("answered on the desktop while the phone shows the card: the card and that house's knocker both go, nothing posted", async ({ page }) => {
  const reads = { mine: waitingRead("mine", [asking("x1")], ["other"]), other: waitingRead("other", [asking("o1")]) };
  const posts = await liveMock(page, [house("mine", "needs-you"), house("other", "needs-you")], reads);
  await page.goto(`${hub.origin}/#mine`);
  await expect(page.locator(".approval")).toBeVisible();
  await expect(knocker(page, "other")).toBeVisible();
  reads.mine.approvals = [];
  reads.mine.othersNeedYou = [];
  await expect(page.locator(".approval")).toHaveCount(0, { timeout: 5000 });
  await expect(page.locator(".knocker")).toHaveCount(0, { timeout: 5000 });
  expect(posts).toEqual([]);
});

// ---- the knocker over the card

for (const [name, size] of [["375x667", { width: 375, height: 667 }], ["landscape", null], ["short landscape 568x300", { width: 568, height: 300 }]] as const) {
  // Why (landscape): with four other houses waiting, the stacked knockers' bodies sit over Allow, so a tap on Allow opens another house.
  test(`${name}: four other houses' knockers never sit over Allow, Deny or Send`, async ({ page }) => {
    if (size !== null) await page.setViewportSize(size);
    else await page.setViewportSize(iPhone15Landscape.viewport);
    const reads = { mine: waitingRead("mine", [asking("c1")], ["y1", "y2", "y3", "y4"]) };
    await liveMock(page, ["mine", "y1", "y2", "y3", "y4"].map((project) => house(project, "needs-you")), reads);
    await page.goto(`${hub.origin}/#mine`);
    const card = page.locator(".approval");
    await expect(knocker(page, "y1")).toBeVisible();
    await page.waitForTimeout(1200);
    // The composer holds Attach and Send; neither may sit under a knocker.
    for (const target of [card.getByRole("button", { name: "Allow" }), card.getByRole("button", { name: "Deny" }), ...(await page.locator("#composer button:not([hidden])").all())]) {
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      if (box === null) throw new Error("no box");
      // Anywhere on the control, not just its middle: a finger lands near the edges too.
      for (const across of [0.05, 0.5, 0.95]) {
        for (const down of [0.05, 0.5, 0.95]) {
          const hit = await hitAt(page, { x: box.x + box.width * across, y: box.y + box.height * down });
          expect(hit, `${await target.textContent()} at ${across},${down}`).not.toContain(".knocker");
        }
      }
    }
  });
}

test("rotating to landscape and back mid-knock keeps the knocker whole on screen and tappable", async ({ page }) => {
  await liveMock(page, [house("spin", "needs-you"), house("calm")], { spin: waitingRead("spin", [asking("r1")]) });
  await page.goto(`${hub.origin}/`);
  const crew = knocker(page, "spin");
  await expect(crew).toBeVisible();
  for (const size of [iPhone15Landscape.viewport, iPhone15.viewport]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(500);
    const box = await page.locator(".knocker canvas").boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 0.5);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 0.5);
  }
  await crew.click();
  await expect(page.locator("#house-name")).toHaveText("spin");
});

// ---- names

const NAMES = ["🏠🔥 kite", "مرحبا-بيت", "a".repeat(40), "日本語の家", "Ωmega·ßtraße", "<b>bold</b>"];

for (const name of NAMES) {
  test(`the name ${JSON.stringify(name.slice(0, 12))} is named, fits, and the knocker says it`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await liveMock(page, [house(name, "needs-you"), house("other", "needs-you")], { [name]: waitingRead(name, [asking("n1")], ["other"]) });
    await page.goto(`${hub.origin}/`);
    await expect(knocker(page, name)).toBeVisible();
    await knocker(page, name).click();
    const heading = page.locator("#house-name");
    await expect(heading).toHaveText(name);
    await expect(page.locator("b")).toHaveCount(0);
    await expectNoSidewaysOverflow(page);
    const fits = await heading.evaluate((element) => {
      const svg = element.querySelector("svg");
      return svg === null || svg.getBoundingClientRect().right <= element.getBoundingClientRect().right + 0.5;
    });
    expect(fits).toBe(true);
  });
}

test("a house name in any script reads as its name, not a row of hollow boxes", async ({ page }) => {
  // Why: the titles were once drawn in pixel letters, where every unknown letter was the font's hollow "missing" box. They are plain type now.
  await liveMock(page, [house("日本語の家", "idle")], {});
  await page.goto(`${hub.origin}/#${encodeURIComponent("日本語の家")}`);
  const heading = page.locator("#house-name");
  await expect(heading).toHaveText("日本語の家");
  expect(await heading.evaluate((element) => element.querySelector("svg") === null && element.getBoundingClientRect().width > 4)).toBe(true);
});

// ---- the composer

test("a 5,000-letter message is stopped on the phone with the hub's real 4,000 cap", async ({ page }) => {
  // Why: phone.js takes MESSAGE_LETTERS_AT_MOST from widget/chat.js (20,000), but the hub refuses past 4,000 and its reason sends you to a "full view" the phone doesn't have.
  const posts = await liveMock(page, [house("solo")], { solo: readOf("solo") }, () => ({ sent: false, reason: "That message is too long for the chat box. Open the full view for it." }));
  await page.goto(`${hub.origin}/#solo`);
  await page.getByRole("textbox", { name: "Message to the crew" }).fill("x".repeat(5000));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("#said")).toContainText("4,000");
  expect(posts.filter((post) => post.path.endsWith("/send"))).toEqual([]);
});

test("pasted HTML and script in the composer, a turn, a request and its whole view stay text and never run", async ({ page }) => {
  const evil = `<img src=x onerror="window.__ran=1"><script>window.__ran=2</script><svg onload="window.__ran=3">`;
  const reads = {
    solo: waitingRead("solo", [asking("h1", { words: `Hexx wants to run ${evil}`, truncated: true, risk: "risky", why: evil })]),
  };
  reads.solo.turns = [{ who: "you", text: evil }];
  await mockHub(page, [house("solo", "needs-you")], reads, (path) => (path.includes("/approvals/") ? { id: "h1", fullWords: evil } : path.endsWith("/run") ? { picture: null, words: null } : { sent: true }));
  await page.goto(`${hub.origin}/#solo`);
  await page.getByRole("textbox", { name: "Message to the crew" }).fill(evil);
  await page.getByRole("button", { name: "Show the whole request" }).click();
  await expect(page.locator(".approval pre")).toHaveText(evil);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran)).toBeUndefined();
  // The attach preview's and the last-run fold's own empty <img>s are the app's, not pasted.
  expect(await page.locator("main :not(.attached, .last-run) > img, main script, main svg[onload], #log svg").count()).toBe(0);
});

// ---- history and reloads

test("back and forward between the street and a chat, and a reload mid-chat, land on the right screen", async ({ page }) => {
  await liveMock(page, [house("solo", "needs-you"), house("calm")], { solo: waitingRead("solo", [asking("h1")]) });
  await page.goto(`${hub.origin}/`);
  await page.locator(".house").first().click();
  await expect(page.locator("#house-name")).toHaveText("solo");
  await page.goBack();
  await expect(page.locator("#home")).toBeVisible();
  await page.goForward();
  await expect(page.locator("#house-name")).toHaveText("solo");
  await expect(page.locator(".approval")).toBeVisible();
  await page.reload();
  await expect(page.locator("#house-name")).toHaveText("solo");
  await expect(page.locator(".approval")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#home")).toBeVisible();
  await expect(page.locator("#chat")).toBeHidden();
});

// ---- sound in the background

async function countTones(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const counts = { started: 0 };
    (window as unknown as { __tones: typeof counts }).__tones = counts;
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      createOscillator() {
        const tone = super.createOscillator();
        const start = tone.start.bind(tone);
        tone.start = (...args: Parameters<OscillatorNode["start"]>) => {
          counts.started += 1;
          start(...args);
        };
        return tone;
      }
    };
  });
}
const tones = (page: Page) => page.evaluate(() => (window as unknown as { __tones: { started: number } }).__tones.started);
const goHidden = (page: Page, hidden: boolean) =>
  page.evaluate((hide) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hide });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hide ? "hidden" : "visible") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

test("a page in the background doesn't keep knocking out loud with each poll", async ({ page }) => {
  // Why: knock.js stops its frames when hidden, but every chat poll still calls show() -> draw(), which plays the knock for all the beats missed.
  test.setTimeout(60_000);
  await countTones(page);
  await liveMock(page, [house("mine", "working"), house("loud", "needs-you")], { mine: readOf("mine", { running: true, othersNeedYou: ["loud"] }) });
  await page.goto(`${hub.origin}/#mine`);
  await page.locator("#log").click();
  await expect(knocker(page, "loud")).toBeVisible();
  await goHidden(page, true);
  const before = await tones(page);
  await page.waitForTimeout(20_000);
  expect(await tones(page)).toBe(before);
});

test("sounds off: the knock stays silent, in front or behind", async ({ page }) => {
  test.setTimeout(40_000);
  await countTones(page);
  await liveMock(page, [house("loud", "needs-you"), house("calm")], {});
  await page.goto(`${hub.origin}/`);
  // Off by the volume button, wherever the page keeps it.
  await page.locator("#more").click();
  while ((await page.locator("#volume").getAttribute("data-volume")) !== "0") await page.locator("#volume").click();
  const before = await tones(page);
  await expect(knocker(page, "loud")).toBeVisible();
  await page.waitForTimeout(9000);
  await goHidden(page, true);
  await page.waitForTimeout(7000);
  expect(await tones(page)).toBe(before);
});

test("reduced motion: the knock sounds once on arrival, never again on later polls", async ({ page }) => {
  test.setTimeout(40_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await countTones(page);
  const reads: Record<string, Read> = { mine: readOf("mine", { running: true, othersNeedYou: [] }) };
  await liveMock(page, [house("mine", "working"), house("late", "needs-you")], reads);
  await page.goto(`${hub.origin}/#mine`);
  await page.locator("#log").click();
  const before = await tones(page);
  reads.mine.othersNeedYou = ["late"];
  await expect(knocker(page, "late")).toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(500);
  const arrived = await tones(page);
  expect(arrived).toBeGreaterThan(before);
  await page.waitForTimeout(10_000);
  expect(await tones(page)).toBe(arrived);
  expect(await page.locator("#chat").evaluate((screen) => (screen as HTMLElement).style.translate)).toBe("");
});

// ---- keyboard

test("Tab reaches the knocker, Enter opens its house, and Esc does nothing harmful", async ({ page }) => {
  const posts = await liveMock(page, [house("keys", "needs-you"), house("calm")], { keys: waitingRead("keys", [asking("e1")]) });
  await page.goto(`${hub.origin}/`);
  await expect(knocker(page, "keys")).toBeVisible();
  let reached = false;
  for (let step = 0; step < 20 && !reached; step += 1) {
    await page.keyboard.press("Tab");
    reached = await knocker(page, "keys").evaluate((button) => button === document.activeElement);
  }
  expect(reached).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.locator("#house-name")).toHaveText("keys");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  expect(answers(posts)).toEqual([]);
});

test("Enter on Allow keeps keyboard focus inside the chat, not dropped to the page", async ({ page }) => {
  // Why: answer() swaps the card's children for the "Allowed" line, removing the focused button, so focus falls to <body>.
  await liveMock(page, [house("keys", "needs-you")], { keys: waitingRead("keys", [asking("e2")]) });
  await page.goto(`${hub.origin}/#keys`);
  await page.locator(".approval").getByRole("button", { name: "Allow" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".approval .done")).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.closest("#chat") !== null)).toBe(true);
});

// ---- the real hub: two tabs, the cookie, the server going away, a long-open page

async function ask(page: Page, project: string, message = "read the plan"): Promise<string> {
  const answer = await page.request.post(`${hub.origin}/api/houses/${project}/send`, { data: { message }, headers: { origin: hub.origin } });
  expect(await answer.json()).toMatchObject({ sent: true });
  let id = "";
  await expect.poll(async () => {
    const read = await (await page.request.get(`${hub.origin}/api/houses/${project}`)).json();
    id = read.approvals?.[0]?.id ?? "";
    return id;
  }).not.toBe("");
  return id;
}

test("two tabs tap Allow together: exactly one answer counts, the other tab says why, and the reply lands in both", async ({ browser }) => {
  const context = await browser.newContext({ ...iPhone15 });
  const [one, two] = [await context.newPage(), await context.newPage()];
  await one.goto(hub.pairLink);
  await expect(one.locator(".house").first()).toBeVisible();
  await ask(one, "rt-one");
  for (const tab of [one, two]) await tab.goto(`${hub.origin}/#rt-one`);
  const allows = [one, two].map((tab) => tab.locator(".approval").getByRole("button", { name: "Allow" }));
  for (const allow of allows) await expect(allow).toBeVisible();
  const outcomes: boolean[] = [];
  for (const tab of [one, two]) tab.on("response", async (response) => {
    if (response.url().endsWith("/answer")) outcomes.push((await response.json()).answered === true);
  });
  await Promise.all(allows.map((allow) => allow.click()));
  await expect.poll(() => outcomes.length).toBe(2);
  expect(outcomes.filter(Boolean)).toHaveLength(1);
  for (const tab of [one, two]) await expect(tab.locator(".turn.agent").last()).toContainText("I read PLAN.md.", { timeout: 15_000 });
  await context.close();
});

test("the cookie cleared while a knocker waits: the pair screen, and no knocker left behind", async ({ page, context }) => {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await ask(page, "rt-two");
  await page.goto(`${hub.origin}/#rt-one`);
  await expect(knocker(page, "rt-two")).toBeVisible();
  await context.clearCookies();
  await expect(page.locator("#pair")).toBeVisible({ timeout: 5000 });
  await expect(page.locator(".knocker")).toHaveCount(0);
  // Tidy: the request goes, for the next test. Pairing again finishes in the page after it loads.
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  const read = await (await page.request.get(`${hub.origin}/api/houses/rt-two`)).json();
  await page.request.post(`${hub.origin}/api/houses/rt-two/answer`, { data: { id: read.approvals[0].id, choice: "deny" }, headers: { origin: hub.origin } });
});

test("the server killed and back, and the phone offline and back: Allow on the same card still works", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await ask(page, "rt-three");
  await page.goto(`${hub.origin}/#rt-three`);
  const allow = page.locator(".approval").getByRole("button", { name: "Allow" });
  await expect(allow).toBeVisible();
  await hub.stop();
  await expect(page.locator("body")).toHaveAttribute("data-offline", "yes", { timeout: 15_000 });
  await hub.restart();
  await expect(page.locator("body")).not.toHaveAttribute("data-offline", "yes", { timeout: 15_000 });
  await context.setOffline(true);
  await allow.click();
  await expect(allow).toBeEnabled({ timeout: 15_000 });
  await context.setOffline(false);
  await page.waitForTimeout(2500);
  await page.locator(".approval").getByRole("button", { name: "Allow" }).click();
  await expect(page.locator(".turn.agent").last()).toContainText("I read PLAN.md.", { timeout: 15_000 });
});

test("a page left open for hours keeps knocking and polling, with no errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (problem) => errors.push(problem.message));
  await page.clock.install();
  await liveMock(page, [house("late", "needs-you"), house("calm")], {});
  let polls = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/houses")) polls += 1;
  });
  await page.goto(`${hub.origin}/`);
  await expect(knocker(page, "late")).toBeVisible();
  await page.clock.runFor(5000);
  await page.clock.fastForward("03:00:00");
  const before = polls;
  await page.clock.runFor(20_000);
  expect(polls).toBeGreaterThan(before);
  await expect(knocker(page, "late")).toBeVisible();
  expect(errors).toEqual([]);
});
