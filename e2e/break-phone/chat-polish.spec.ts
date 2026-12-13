import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "./boot";
import { agentSaid, expectNoSidewaysOverflow, house, mockHub, readOf, type Approval } from "./mocked";

// Step 61e: the chat screen's polish from the 61d review (A1 to A11), on canned
// /api answers so each look can be set up exactly.
test.use(iPhone15);

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
});
test.afterAll(async () => hub?.close());

const HEXX = { agent: "hexx", display: "Hexx" };

function askingRead(approval: Approval, more: Partial<Record<string, unknown>> = {}) {
  return readOf("asking", { running: true, answering: HEXX, turns: [{ who: "you", text: "ship it" }], approvals: [approval], ...more });
}

/** Opens a mocked chat and keeps every POST it makes. */
async function openMocked(page: Page, read: ReturnType<typeof readOf>, extraHouses: string[] = []): Promise<{ path: string; body: unknown }[]> {
  const posts: { path: string; body: unknown }[] = [];
  const project = read.project;
  await mockHub(page, [house(project), ...extraHouses.map((name) => house(name, "needs-you"))], { [project]: read }, (path, body) => {
    posts.push({ path, body });
    return { sent: true, answered: true };
  });
  await page.goto(`${hub.origin}/#${project}`);
  await expect(page.locator("#house-name")).toHaveText(project);
  return posts;
}

const answers = (posts: { path: string; body: unknown }[]) => posts.filter((post) => post.path.endsWith("/answer"));

test("A1: a risky request says why, and Allow needs a held press; a tap sends nothing", async ({ page }) => {
  const posts = await openMocked(page, askingRead({ id: "risky-1", words: "Hexx wants to run git push", risk: "risky", why: "It pushes to GitHub." }));
  const card = page.locator(".approval");
  await expect(card).toHaveAttribute("data-risk", "risky");
  await expect(card.locator(".title")).toHaveText("Run git push");
  await expect(card.locator(".why")).toHaveText("It pushes to GitHub.");
  expect(await card.evaluate((element) => getComputedStyle(element).borderTopColor)).toBe("rgb(255, 59, 92)");
  await expect(page.locator("#answering")).toHaveText("Hexx needs you");

  // A3: the request takes the bottom.
  await expect(page.locator("#quick")).toBeHidden();
  expect(await page.locator("#log").evaluate((element) => getComputedStyle(element).opacity)).toBe("0.5");

  const allow = card.getByRole("button", { name: "Hold to allow" });
  await allow.tap();
  await allow.click();
  await page.waitForTimeout(900);
  expect(answers(posts)).toEqual([]);

  // Let go before the fill ends: still nothing.
  const box = await allow.boundingBox();
  if (box === null) throw new Error("Allow has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
  await page.waitForTimeout(700);
  expect(answers(posts)).toEqual([]);

  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await expect.poll(() => answers(posts).length).toBe(1);
  expect(answers(posts)[0].body).toEqual({ id: "risky-1", choice: "allow" });
});

test("A1: read and change requests keep a plain one-tap Allow, in calm and normal outlines", async ({ page }) => {
  const posts = await openMocked(page, askingRead({ id: "read-1", words: "Hexx wants to read PLAN.md", risk: "read" }));
  const card = page.locator(".approval");
  await expect(card).toHaveAttribute("data-risk", "read");
  await expect(card.locator(".why")).toHaveCount(0);
  expect(await card.evaluate((element) => getComputedStyle(element).borderTopColor)).toBe("rgb(31, 163, 166)");
  await card.getByRole("button", { name: "Allow", exact: true }).tap();
  await expect.poll(() => answers(posts).length).toBe(1);
});

test("A2: Allow flips the card to 'Allowed', leaves a log line, and Stop grows for the rest of the reply", async ({ page }) => {
  await openMocked(page, askingRead({ id: "read-2", words: "Hexx wants to read PLAN.md", risk: "change" }));
  await expect(page.locator("#stop")).toBeVisible();
  await expect(page.locator("#send")).toBeHidden();
  await expect(page.locator("#stop")).toHaveAttribute("data-big", "no");
  await page.locator(".approval").getByRole("button", { name: "Allow", exact: true }).tap();
  await expect(page.locator(".approval .done")).toHaveText("Allowed: read PLAN.md");
  await expect(page.locator(".approval button")).toHaveCount(0);
  await expect(page.locator(".log .note")).toHaveText("Allowed: read PLAN.md");
  await expect(page.locator("#stop")).toHaveAttribute("data-big", "yes");
  await expect(page.locator("#stop")).toContainText("Stop");
});

test("A2: Deny is calm (stone and cloud, not red) and sits 12px left of Allow", async ({ page }) => {
  await openMocked(page, askingRead({ id: "c-1", words: "Hexx wants to edit app.ts", risk: "change" }));
  const deny = page.locator(".approval").getByRole("button", { name: "Deny" });
  const allow = page.locator(".approval").getByRole("button", { name: "Allow", exact: true });
  const look = await deny.evaluate((element) => [getComputedStyle(element).borderTopColor, getComputedStyle(element).color]);
  expect(look).toEqual(["rgb(61, 77, 102)", "rgb(188, 203, 220)"]);
  const [left, right] = [await deny.boundingBox(), await allow.boundingBox()];
  expect(Math.round((right?.x ?? 0) - ((left?.x ?? 0) + (left?.width ?? 0)))).toBe(12);
  expect(left?.height ?? 0).toBeGreaterThanOrEqual(56);
});

test("A4: Parallel and Push ask first, Not now left and the yes right in magenta", async ({ page }) => {
  const posts = await openMocked(page, readOf("quiet", { turns: [{ who: "you", text: "hi" }, agentSaid("Hey.")] }));
  const more = page.locator("#quick").getByRole("button", { name: /^More/ });
  await more.tap();
  await page.locator("#quick-tray").getByRole("button", { name: "Parallel" }).tap();
  const confirm = page.locator("#confirm");
  const notNow = confirm.getByRole("button", { name: "Not now" });
  const runIt = confirm.getByRole("button", { name: "Run it" });
  expect(((await notNow.boundingBox())?.x ?? 0) < ((await runIt.boundingBox())?.x ?? 0)).toBe(true);
  expect(await runIt.evaluate((element) => [getComputedStyle(element).backgroundColor, getComputedStyle(element).color])).toEqual(["rgb(255, 43, 214)", "rgb(234, 243, 255)"]);
  await expect(page.locator("#quick")).toBeHidden();
  await notNow.tap();
  await expect(confirm).toBeHidden();

  await more.tap();
  await page.locator("#quick-tray").getByRole("button", { name: "Commit + push" }).tap();
  await expect(confirm).toContainText("Commit and push quiet?");
  await confirm.getByRole("button", { name: "Not now" }).tap();
  expect(posts.filter((post) => post.path.endsWith("/send"))).toEqual([]);
  await more.tap();
  await page.locator("#quick-tray").getByRole("button", { name: "Commit + push" }).tap();
  await confirm.getByRole("button", { name: "Push it" }).tap();
  await expect.poll(() => posts.filter((post) => post.path.endsWith("/send")).length).toBe(1);
});

test.describe("A5 at 320px wide", () => {
  test.use({ ...iPhone15, viewport: { width: 320, height: 700 } });

  // Step 70: one everyday row; Link, Push and Parallel wait in a tray above it, behind More.
  test("the hotbar keeps the everyday asks in one row and the risky ones in a tray above it, nothing cut or sticking out", async ({ page }) => {
    await openMocked(page, readOf("quiet", { turns: [{ who: "you", text: "hi" }, agentSaid("Hey.")] }));
    const row = page.locator("#quick .quick-row:not(.quick-tray) button:visible");
    await expect(row).toHaveText(["Next", "To do", "More"]);
    await page.locator("#quick").getByRole("button", { name: /^More/ }).tap();
    const tray = page.locator("#quick-tray button:visible");
    await expect(tray.first()).toBeVisible();
    for (const slots of [row, tray]) {
      const boxes = await slots.evaluateAll((buttons) => buttons.map((button) => ({ ...button.getBoundingClientRect().toJSON(), cut: [...button.querySelectorAll("span")].some((span) => span.scrollWidth > span.clientWidth) })));
      for (const box of boxes) {
        expect(box.cut).toBe(false);
        expect(box.right).toBeLessThanOrEqual(320);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }
    // A clear gap between the tray and the row, so a thumb can't slide from Next onto Push.
    const trayBottom = Math.max(...(await tray.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().bottom))));
    const rowTop = Math.min(...(await row.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top))));
    expect(rowTop - trayBottom).toBeGreaterThanOrEqual(10);
    await expectNoSidewaysOverflow(page);
  });

  test("Resume takes Next's slot after a stopped reply", async ({ page }) => {
    await openMocked(page, readOf("stopped", { turns: [{ who: "you", text: "hi" }, agentSaid("Hal")], resumable: true }));
    await expect(page.locator("#quick .quick-row:not(.quick-tray) button:visible")).toHaveText(["Resume", "To do", "More"]);
  });
});

test("A9: another house waiting shows a lamp badge by Back, and tapping it opens that house", async ({ page }) => {
  await openMocked(page, readOf("here", { othersNeedYou: ["needy"] }), ["needy"]);
  const badge = page.getByRole("button", { name: "needy needs you", exact: true });
  await expect(badge).toBeVisible();
  expect(await badge.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(255, 43, 214)");
  await badge.tap();
  await expect(page.locator("#house-name")).toHaveText("needy");
  await expect(badge).toBeHidden();
});
