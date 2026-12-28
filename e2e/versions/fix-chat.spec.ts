import { expect, test, type Page, type Route } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";

// The fix button and its small chat (step 179). /api/fixes is answered here by a small stand-in,
// so no real fix ever starts. FIX_SHOTS=<folder> saves screenshots there.

const PAGE = "/phone/versions/stage/index.html";
const PICTURE = (color: string, words: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="393" height="852"><rect width="393" height="852" fill="#0b0e11"/><rect x="24" y="330" width="345" height="430" rx="28" fill="${color}"/><text x="196" y="560" fill="#eef2f3" font-size="30" text-anchor="middle" font-family="sans-serif">${words}</text></svg>`;

type Fix = {
  id: string;
  text: string;
  screen: string;
  at: string;
  updatedAt: string;
  state: "saved" | "working" | "ready" | "going-live" | "live" | "needs-you" | "dropped";
  note: string;
  waitsFor: string | null;
  messages: { who: "you" | "crew"; text: string; at: string }[];
  progress?: { step: "looking" | "building" | "checking"; doing: string | null; minutes: number; unread: number } | null;
  pictures: { before: string | null; after: string | null };
};
type Stand = { fixes: Fix[]; asked: { path: string; body: unknown }[]; away: boolean; missing: boolean; refuse: string | null };

const now = () => new Date().toISOString();
const fixOf = (text: string, more: Partial<Fix> = {}): Fix => ({ id: "fix-1", text, screen: "the stage", at: now(), updatedAt: now(), state: "saved", note: "", waitsFor: null, messages: [{ who: "you", text, at: now() }], pictures: { before: null, after: null }, ...more });

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter", "money-crew", "content-pipeline"]);
});
test.afterAll(async () => hub?.close());
test.use({ ...iPhone15 });

/** Pictures are taken at the Home Screen app's real size, notch and all. */
async function asInstalled(page: Page): Promise<void> {
  if (!process.env.FIX_SHOTS) return;
  await page.setViewportSize({ width: 393, height: 852 });
  const chrome = await page.context().newCDPSession(page);
  await chrome.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
}

async function openStage(page: Page, fixes: Fix[] = [], more: Partial<Stand> = {}): Promise<Stand> {
  const stand: Stand = { fixes, asked: [], away: false, missing: false, refuse: null, ...more };
  await page.route("**/api/usage", (route) => route.fulfill({ json: { window: null, week: null } }));
  await page.route("**/picture-*.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: route.request().url().includes("before") ? PICTURE("#3a2020", "Cut off") : PICTURE("#1f2f36", "All there") }));
  await page.route(/\/api\/fixes(\/.*)?$/, async (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/fixes", "");
    if (stand.missing) return route.fulfill({ status: 404, json: { reason: "Nothing here." } });
    if (stand.away) return route.abort("connectionrefused");
    if (route.request().method() === "GET") {
      if (path === "") return route.fulfill({ json: { fixes: stand.fixes, live: "abc1234" } });
      const found = stand.fixes.find((fix) => `/${fix.id}` === path);
      return found === undefined ? route.fulfill({ status: 404, json: { reason: "That fix isn't here." } }) : route.fulfill({ json: found });
    }
    const body = route.request().postDataJSON() as { text?: string; screen?: string };
    if (stand.refuse !== null) return route.fulfill({ status: 409, json: { reason: stand.refuse } });
    stand.asked.push({ path, body });
    if (path === "") {
      const made = fixOf(body.text ?? "", { id: `fix-${stand.fixes.length + 1}`, screen: body.screen ?? "" });
      stand.fixes.unshift(made);
      return route.fulfill({ json: made });
    }
    const [, id, what] = path.split("/");
    const fix = stand.fixes.find((each) => each.id === id)!;
    if (what === "say") Object.assign(fix, { state: "working", note: "", messages: [...fix.messages, { who: "you", text: body.text ?? "", at: now() }] });
    if (what === "yes") fix.state = "going-live";
    if (what === "drop") fix.state = "dropped";
    return route.fulfill({ json: fix });
  });
  await asInstalled(page);
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 20_000 });
  return stand;
}

const fixButton = (page: Page) => page.locator("#fix-open");
const chat = (page: Page) => page.locator("#fix-chat");
const box = (page: Page) => chat(page).locator("textarea");

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.FIX_SHOTS) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.FIX_SHOTS}/${name}.png` });
}

async function openProject(page: Page, name: string): Promise<void> {
  await page.locator(".label").filter({ hasText: new RegExp(`^${name}$`) }).click();
  await expect(page.locator("#focus-name")).toHaveText(name);
  await expect(page.locator("#focus .room-lines")).toBeVisible();
}

/** Marks the page, so a reload shows as the mark being gone. */
const mark = (page: Page) => page.evaluate(() => ((window as unknown as { stillHere: boolean }).stillHere = true));
const isMarked = (page: Page) => page.evaluate(() => (window as unknown as { stillHere?: boolean }).stillHere === true).catch(() => true);

const READY = (more: Partial<Fix> = {}) =>
  fixOf("The bottom of the panel is cut off", {
    state: "ready",
    note: "The panel was taller than the screen. Now it stops above the bottom edge.",
    messages: [
      { who: "you", text: "The bottom of the panel is cut off", at: now() },
      { who: "crew", text: "Found it. The panel didn't leave room for the bar at the bottom.", at: now() },
    ],
    pictures: { before: "/picture-before.svg", after: "/picture-after.svg" },
    ...more,
  });

test("opens over a project's room, and closing leaves the room exactly as it was", async ({ page }) => {
  await openStage(page);
  await openProject(page, "boxcutter");
  const room = page.locator("#focus .room .say-field");
  await room.fill("half a thought");
  await page.waitForTimeout(600);
  const before = await page.locator("#focus").boundingBox();
  await expect(fixButton(page)).toHaveAccessibleName("Fix something");
  await fixButton(page).click();
  await expect(chat(page)).toBeVisible();
  await expect(chat(page).getByRole("heading")).toHaveText("What's off?");
  await expect(box(page)).toBeFocused();
  await expect(page.locator("#focus")).toBeVisible();
  expect(await page.locator("#focus").boundingBox()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(chat(page)).toBeHidden();
  await expect(page.locator("#focus-name")).toHaveText("boxcutter");
  await expect(room).toHaveValue("half a thought");
  // A tap outside closes only the chat, and words typed there wait for the next time.
  await fixButton(page).click();
  await box(page).fill("not sent yet");
  await page.mouse.click(200, 640);
  await expect(chat(page)).toBeHidden();
  await expect(page.locator("#focus")).toBeVisible();
  await fixButton(page).click();
  await expect(box(page)).toHaveValue("not sent yet");
});

test("stays in reach over every screen, off the back and close buttons, and names the screen it's on", async ({ page }) => {
  test.setTimeout(90_000);
  const stand = await openStage(page);
  const reach = async (screen: string) => {
    const button = (await fixButton(page).boundingBox())!;
    expect(button.width).toBeGreaterThanOrEqual(44);
    expect(button.height).toBeGreaterThanOrEqual(44);
    const touching = await page.locator("header.top button, #focus button, #focus h2, #settings button, #sheet button, #usage-open").evaluateAll(
      (all, mine) =>
        all
          .filter((each) => each.getClientRects().length > 0 && each.closest(".focus:not(.shown)") === null)
          .filter((each) => {
            // A full chat covers the top buttons, so those can't be hit there anyway.
            if (each.closest("header.top") !== null && document.querySelector(".focus.full") !== null) return false;
            const box = document.createRange();
            box.selectNodeContents(each);
            const at = each.matches("h2") ? box.getBoundingClientRect() : each.getBoundingClientRect();
            return at.left < mine.x + mine.width && at.right > mine.x && at.top < mine.y + mine.height && at.bottom > mine.y;
          })
          .map((each) => each.getAttribute("aria-label") ?? each.textContent),
      button,
    );
    expect(touching, screen).toEqual([]);
    await fixButton(page).click();
    await box(page).fill(`from ${screen}`);
    await chat(page).getByRole("button", { name: "Send" }).click();
    await expect(chat(page).getByRole("heading")).toHaveText("Saved");
    expect(stand.asked.at(-1)!.body).toEqual({ text: `from ${screen}`, screen });
    await page.keyboard.press("Escape");
    stand.fixes = [];
    await page.reload();
    await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 20_000 });
  };
  await reach("the stage");
  await openProject(page, "money crew");
  await reach("money crew's room");
  await page.locator(".hall-tag").click();
  await expect(page.locator("#focus-name")).toHaveText("Hall");
  await reach("the Hall");
  await page.locator(".classroom-tag").click();
  await reach("the Classroom");
  await page.locator(".tag").filter({ hasText: /^Sora$/ }).click();
  await page.locator("#focus .size-toggle").click();
  await expect(page.locator("#focus")).toHaveClass(/full/);
  await shoot(page, "over-full-chat");
  await reach("Sora's panel");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await reach("Settings");
});

test("the first line is saved right away, then the thread shows how it's going", async ({ page }) => {
  const stand = await openStage(page);
  await shoot(page, "stage");
  await fixButton(page).click();
  await shoot(page, "chat-empty");
  await box(page).fill("The hint sits on top of a name");
  await box(page).press("Enter");
  await expect(chat(page).getByRole("heading")).toHaveText("Saved");
  await expect(chat(page)).toContainText("Close this any time. It'll still be here.");
  await expect(chat(page).locator(".fix-line.mine")).toHaveText(["YouThe hint sits on top of a name"]);
  await expect(box(page)).toHaveValue("");
  Object.assign(stand.fixes[0], { state: "working", note: "Hexx is moving the hint down.", messages: [...stand.fixes[0].messages, { who: "crew", text: "I see it. The hint doesn't leave room for a second line of names.", at: now() }] });
  await expect(chat(page).getByRole("heading")).toHaveText("Working on it", { timeout: 8000 });
  await expect(chat(page)).toContainText("Hexx is moving the hint down.");
  await expect(chat(page).locator(".fix-line").last()).toContainText("I see it.");
  await expect(fixButton(page)).toHaveClass(/working/);
  await shoot(page, "chat-working");
  await box(page).fill("It's worse on the Hall");
  await chat(page).getByRole("button", { name: "Send" }).click();
  await expect(chat(page).locator(".fix-line").last()).toContainText("It's worse on the Hall");
  expect(stand.asked.at(-1)).toEqual({ path: "/fix-1/say", body: { text: "It's worse on the Hall" } });
});

const steps = (page: Page) => chat(page).locator(".fix-steps li");

test("shows how far Hexx is, that an added line was heard, and where it ends", async ({ page }) => {
  const stand = await openStage(page, [fixOf("Where's the sound at", { state: "working", note: "Hexx is on it.", progress: { step: "looking", doing: null, minutes: 0, unread: 0 } })]);
  await fixButton(page).click();
  await expect(steps(page)).toHaveText(["Looking", "Building", "Checking", "Ready"]);
  await expect(steps(page).nth(0)).toHaveAttribute("aria-current", "step");
  await expect(chat(page)).toContainText("Just started");
  await expect(chat(page)).toContainText("Hexx is on it.");
  await expect(chat(page).locator(".fix-unread")).toBeHidden();
  Object.assign(stand.fixes[0]!, { messages: [...stand.fixes[0]!.messages, { who: "you", text: "Hello?", at: now() }], progress: { step: "building", doing: "Found it, now building it.", minutes: 3, unread: 1 } });
  await expect(steps(page).nth(1)).toHaveAttribute("aria-current", "step", { timeout: 8000 });
  await expect(steps(page).nth(0)).toHaveClass("done");
  await expect(chat(page)).toContainText("3 min so far");
  await expect(chat(page).locator(".fix-status")).toHaveText("Found it, now building it.");
  await expect(chat(page).locator(".fix-unread")).toHaveText("Got it. Hexx reads this as soon as this round is done.");
  await shoot(page, "progress-building");
  Object.assign(stand.fixes[0]!, READY({ text: "Where's the sound at", messages: stand.fixes[0]!.messages, progress: null }));
  await expect(page.locator(".fix-steps .done")).toHaveCount(4, { timeout: 8000 });
  await expect(chat(page).getByRole("heading")).toHaveText("Ready for you");
  await expect(chat(page).locator(".fix-unread")).toBeHidden();
  await expect(chat(page)).not.toContainText("min so far");
  await shoot(page, "progress-ready");
});

test("the smallest iPhone: the progress steps stay on one line each", async ({ page }) => {
  await openStage(page, [fixOf("The hint sits on a name", { state: "working", note: "Hexx is on it.", progress: { step: "checking", doing: "Built it, now checking it on a small screen.", minutes: 12, unread: 0 } })]);
  await page.setViewportSize({ width: 320, height: 568 });
  await fixButton(page).click();
  await expect(steps(page)).toHaveCount(4);
  const sizes = await steps(page).evaluateAll((all) => all.map((each) => [each.scrollWidth - each.clientWidth, each.getBoundingClientRect().height]));
  for (const [over, height] of sizes) {
    expect(over).toBeLessThanOrEqual(0);
    expect(height).toBeLessThan(34);
  }
  await shoot(page, "progress-small");
});

test("with the chat closed, the stage says when a fix is ready", async ({ page }) => {
  const stand = await openStage(page, [fixOf("The dot is missing", { state: "working", note: "Hexx is on it." })]);
  await expect(fixButton(page)).toHaveClass(/working/);
  Object.assign(stand.fixes[0]!, READY());
  await expect(page.locator(".fix-toast")).toContainText("Your fix is ready. Tap the wrench to see it.", { timeout: 25_000 });
  await expect(fixButton(page)).toHaveClass(/waiting/);
  await shoot(page, "progress-toast");
});

test("a line that couldn't be saved says why and keeps the words", async ({ page }) => {
  const stand = await openStage(page, [], { refuse: "The hub's disk is full, so this wasn't saved." });
  await fixButton(page).click();
  await box(page).fill("The ring is blank");
  await box(page).press("Enter");
  await expect(chat(page).getByRole("alert")).toHaveText("The hub's disk is full, so this wasn't saved.");
  await expect(box(page)).toHaveValue("The ring is blank");
  stand.refuse = null;
  stand.away = true;
  await box(page).press("Enter");
  await expect(chat(page).getByRole("alert")).toHaveText("Couldn't reach the hub. Your words are still here.");
  await expect(chat(page).getByRole("heading")).toHaveText("What's off?");
});

test("held up: it says what it waits for, in a whole sentence", async ({ page }) => {
  const stand = await openStage(page, [fixOf("The dot is missing", { note: "Saved.", waitsFor: "Claude's limit resets at 1:50 PM" })]);
  // Nobody has started it, so the wrench doesn't say the crew is on it.
  await expect(fixButton(page)).toHaveAccessibleName("Fix something");
  await expect(fixButton(page)).not.toHaveClass(/working/);
  await fixButton(page).click();
  await expect(chat(page).getByRole("heading")).toHaveText("Saved, not started yet");
  await expect(chat(page)).toContainText("Waiting. Claude's limit resets at 1:50 PM.");
  stand.fixes[0]!.waitsFor = "the fix before it";
  await expect(chat(page)).toContainText("Waiting for the fix before it.", { timeout: 10_000 });
});

test("the smallest iPhone: every button and hint fits", async ({ page }) => {
  await openStage(page, [READY()]);
  await page.setViewportSize({ width: 320, height: 568 });
  await fixButton(page).click();
  await expect(chat(page).getByRole("button", { name: "Put it on my phone" })).toBeVisible();
  await page.waitForTimeout(500);
  await shoot(page, "smallest-phone");
  const spill = await chat(page).evaluate((panel) => {
    const edge = panel.getBoundingClientRect().right - 12;
    return [...panel.querySelectorAll("button, textarea")].filter((each) => each.getBoundingClientRect().right > edge).map((each) => each.textContent);
  });
  expect(spill).toEqual([]);
});

test("ready on a phone with Safari's bars showing: both pictures and their names still fit", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 659 });
  await openStage(page, [READY()]);
  await fixButton(page).click();
  await expect(chat(page).locator(".fix-picture figcaption").last()).toBeInViewport({ ratio: 1 });
  await shoot(page, "chat-ready-short");
});

test("ready: a dot, both pictures, then yes, a restart, and back on the same screen", async ({ page }) => {
  test.setTimeout(90_000);
  const stand = await openStage(page, [READY()]);
  await expect(fixButton(page)).toHaveClass(/waiting/);
  await expect(fixButton(page)).toHaveAccessibleName("Fix something. One is waiting on you");
  await shoot(page, "stage-dot");
  await page.locator(".tag").filter({ hasText: /^Sora$/ }).click();
  await page.locator("#focus").getByRole("tab", { name: "Jobs" }).click();
  await fixButton(page).click();
  await expect(chat(page).getByRole("heading")).toHaveText("Ready for you");
  await expect(chat(page).locator(".fix-picture figcaption")).toHaveText(["Before", "After"]);
  const [left, right] = await chat(page).locator(".fix-picture").evaluateAll((all) => all.map((each) => each.getBoundingClientRect().toJSON()));
  expect(left.right).toBeLessThan(right.left);
  await shoot(page, "chat-ready");
  await chat(page).getByRole("button", { name: "See the before picture bigger" }).click();
  const viewer = page.locator(".fix-viewer");
  await expect(viewer.getByRole("heading")).toHaveText("Before");
  await viewer.getByRole("button", { name: "See after" }).click();
  await expect(viewer.getByRole("heading")).toHaveText("After");
  await shoot(page, "picture-bigger");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(chat(page)).toBeVisible();

  await mark(page);
  await chat(page).getByRole("button", { name: "Put it on my phone" }).click();
  await expect(chat(page).getByRole("heading")).toHaveText("Putting it on your phone…");
  expect(stand.asked.map((each) => each.path)).toEqual(["/fix-1/yes"]);
  stand.away = true;
  await expect(chat(page)).toContainText("The hub is restarting. This takes up to a minute.", { timeout: 8000 });
  await expect(chat(page).locator(".fix-said")).toBeEmpty();
  await shoot(page, "chat-going-live");
  stand.fixes[0].state = "live";
  stand.away = false;
  await expect(page.locator(".fix-toast")).toContainText("Fixed, have a look", { timeout: 30_000 });
  expect(await isMarked(page)).toBe(false);
  await expect(page.locator("#focus-name")).toHaveText("Sora");
  await expect(page.locator("#focus").getByRole("tab", { name: "Jobs" })).toHaveAttribute("aria-selected", "true");
  await expect(chat(page)).toBeHidden();
  await shoot(page, "back-fixed");
  // Once is enough: the same finished fix never reloads it again.
  await mark(page);
  await page.waitForTimeout(5000);
  expect(await isMarked(page)).toBe(true);
});

test("comes back to a project's room, and to Settings", async ({ page }) => {
  test.setTimeout(90_000);
  const stand = await openStage(page, [READY({ state: "going-live" })]);
  await openProject(page, "boxcutter");
  stand.fixes[0].state = "live";
  await expect(page.locator(".fix-toast")).toContainText("Fixed, have a look", { timeout: 30_000 });
  await expect(page.locator("#focus-name")).toHaveText("boxcutter");
  await expect(page.locator("#focus .room-lines")).toBeVisible();

  await page.locator("#focus-close").click();
  stand.fixes = [READY({ id: "fix-2", state: "going-live" })];
  await page.reload();
  await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 20_000 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator("#workshop-open").click();
  stand.fixes[0].state = "live";
  await expect(page.locator(".fix-toast")).toContainText("Fixed, have a look", { timeout: 30_000 });
  await expect(page.locator("#settings-title")).toHaveText("Something's off");
  await expect(page.locator("#focus")).toBeHidden();
});

test("never refreshes over words that aren't sent yet", async ({ page }) => {
  test.setTimeout(90_000);
  const stand = await openStage(page, [READY({ state: "going-live" })]);
  await openProject(page, "boxcutter");
  await mark(page);
  const room = page.locator("#focus .room .say-field");
  await room.fill("wait, one more thing");
  stand.fixes[0].state = "live";
  await expect(page.locator(".fix-toast")).toContainText("Fixed. It'll show once you've sent what you typed.", { timeout: 10_000 });
  await page.waitForTimeout(2500);
  expect(await isMarked(page)).toBe(true);
  await expect(room).toHaveValue("wait, one more thing");
  await shoot(page, "held-for-words");
  await room.fill("");
  await expect(page.locator(".fix-toast")).toContainText("Fixed, have a look", { timeout: 30_000 });
  expect(await isMarked(page)).toBe(false);
});

test("Drop it asks once, and several open fixes make a list with Something else", async ({ page }) => {
  const stand = await openStage(page, [READY(), fixOf("The hall name overlaps", { id: "fix-9", state: "working" })]);
  await fixButton(page).click();
  await expect(chat(page).getByRole("heading")).toHaveText("Open fixes");
  await expect(chat(page).locator(".fix-pick")).toHaveCount(2);
  await shoot(page, "chat-list");
  await chat(page).getByRole("button", { name: /The bottom of the panel/ }).click();
  await chat(page).getByRole("button", { name: "Drop it" }).click();
  expect(stand.asked).toEqual([]);
  await chat(page).getByRole("button", { name: "Yes, drop it" }).click();
  await expect(chat(page).getByRole("heading")).toHaveText("Dropped");
  expect(stand.asked.map((each) => each.path)).toEqual(["/fix-1/drop"]);
  await chat(page).getByRole("button", { name: "Something else" }).click();
  await expect(chat(page).getByRole("heading")).toHaveText("What's off?");
  await expect(chat(page).getByRole("button", { name: "1 open fix" })).toBeVisible();
});

test("an older hub without fixes shows no button", async ({ page }) => {
  await openStage(page, [], { missing: true });
  await expect(fixButton(page)).toBeHidden();
});
