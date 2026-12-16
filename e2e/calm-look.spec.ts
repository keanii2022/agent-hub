import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootHub, iPhone15, PHONE_PROJECT, REPO, type BootedHub } from "./break-phone/boot";

// Step 143: walks every main screen (street, its More, a house, the money
// crew, learning, mail, the hall) at phone and desktop width, counts the
// buttons you can see on each, and checks the calm rules: one dark shell
// before the script runs, one place to act per screen, nothing hidden twice.
// CALM_SHOTS=before|after saves <name>-<screen>-<width>.png and the counts into
// the main checkout's docs/references/stage4/143/ (git-excluded).

const SHOTS = join(REPO, "..", "..", "..", "docs", "references", "stage4", "143");
const MONEY_HOUSE = "money-crew";
const WIDTHS = [
  { name: "phone", use: { ...iPhone15, viewport: { width: 390, height: 844 } } },
  { name: "desktop", use: { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false } },
];

let hub: BootedHub;
const moneyFolder = join(mkdtempSync(join(tmpdir(), "calm-money-")), MONEY_HOUSE);
const counts: Record<string, { visible: number; names: string[] }> = {};

test.beforeAll(async () => {
  test.setTimeout(120_000);
  mkdirSync(join(moneyFolder, "lanes"), { recursive: true });
  writeFileSync(
    join(moneyFolder, "lanes", "kit.md"),
    "# Starter kit\n\nStatus: live\nLast moved: 2026-12-10T10:00:00Z\n\n## Numbers\nSales: 120\nCosts: 30\n\n## To do\n- [ ] keani: sign up\n- [ ] hexx: write the listing\n",
  );
  writeFileSync(join(moneyFolder, "lanes", "prints.md"), "# Pixel prints\n\nStatus: idea\nLast moved: never\n\n## To do\n- [ ] sora: draw three\n");
  process.env.HUB_MONEY_FOLDER = moneyFolder;
  hub = await bootHub([MONEY_HOUSE]);
  writeSchool(join(hub.root, "data", "crew-school"));
});

/** Two crew members with a dated lesson, goals and a lesson used on real work, so the board has something to show. */
function writeSchool(school: string): void {
  const today = new Date().toISOString().slice(0, 10);
  const at = new Date().toISOString();
  const member = (agent: string, lesson: string, goals: unknown[]) => {
    mkdirSync(join(school, agent, "creations"), { recursive: true });
    writeFileSync(join(school, agent, "learned.md"), `# ${agent}\n\n## ${today} ${lesson}\nTitle: ${lesson}\nSource: a book.\n`);
    writeFileSync(join(school, agent, "goals.json"), JSON.stringify(goals));
    writeFileSync(join(school, agent, "used.jsonl"), `${JSON.stringify({ at, lesson, how: "Changed a screen.", project: "kite-shop", result: "caught 2 bugs" })}\n`);
  };
  member("sora", "Quiet motion", [{ goal: "Ship a calm screen", kind: "my own growth", steps: 4, done: 2, updated: today }]);
  member("hexx", "Small types", [{ goal: "Fewer bugs per step", kind: "for Keani", steps: 5, done: 1, updated: today }]);
  writeFileSync(join(school, "school.json"), JSON.stringify({ runs: 1, last: { sora: at, hexx: at } }));
}
test.afterAll(async () => {
  await hub?.close();
  if (process.env.CALM_SHOTS) writeFileSync(join(SHOTS, `${process.env.CALM_SHOTS}-counts.json`), `${JSON.stringify(counts, null, 2)}\n`);
});

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
  await page.waitForTimeout(250);
}

/** Counts the buttons a person can see right now (the street's buildings count as one place, the map). */
async function count(page: Page, screen: string, width: string): Promise<number> {
  const names = await page.locator("button:visible").evaluateAll((all) =>
    all
      .filter((b) => !b.closest("#houses") && b.getBoundingClientRect().width > 0)
      .map((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().replace(/\s+/g, " ") || b.id || "(no name)"),
  );
  counts[`${screen}-${width}`] = { visible: names.length, names };
  const folder = process.env.CALM_SHOTS;
  if (folder) {
    await settle(page);
    await page.screenshot({ path: join(SHOTS, `${folder}-${screen}-${width}.png`) });
  }
  return names.length;
}

const press = async (page: Page, target: ReturnType<Page["locator"]>, isPhone: boolean) => (isPhone ? target.tap() : target.click());

async function openStreet(page: Page): Promise<void> {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
}

async function openHouse(page: Page, project: string, isPhone: boolean): Promise<void> {
  await openStreet(page);
  const name = project === MONEY_HOUSE ? /^Money crew hideout/ : new RegExp(`^${project}: `);
  await press(page, page.getByRole("button", { name }), isPhone);
  await expect(page.locator("#house-name")).toHaveText(project);
}

for (const width of WIDTHS) {
  test.describe(width.name, () => {
    test.use(width.use);
    const isPhone = width.name === "phone";

    test("the street and its one menu", async ({ page }) => {
      await openStreet(page);
      await expect(page.locator(".shell")).toBeHidden();
      expect(await count(page, "street", width.name)).toBeLessThanOrEqual(4);
      await press(page, page.locator("#more"), isPhone);
      await expect(page.locator("#more-menu")).toBeVisible();
      await expect(page.locator(".theme-swatch:visible")).toHaveCount(0);
      // 12: "Try the new hubs" sits here while Keani picks a version.
      expect(await count(page, "street-more", width.name)).toBeLessThanOrEqual(12);
    });

    test("a house: the card, then the chat, the rare things behind one More", async ({ page }) => {
      await openHouse(page, PHONE_PROJECT, isPhone);
      expect(await count(page, "house", width.name)).toBeLessThanOrEqual(7);
      await expect(page.getByRole("button", { name: "To do" })).toHaveCount(0);
      await press(page, page.locator("#house-more"), isPhone);
      await expect(page.locator("#house-menu")).toBeVisible();
      await expect(page.locator("#house-menu").getByRole("button", { name: "Commit + push" })).toBeVisible();
      await count(page, "house-more", width.name);
    });

    test("the money crew reads at a glance", async ({ page }) => {
      await openHouse(page, MONEY_HOUSE, isPhone);
      await expect(page.locator("#money")).toBeVisible();
      await expect(page.locator("#money")).toContainText("Starter kit");
      await expect(page.locator("#money").getByRole("button")).toHaveCount(0);
      await count(page, "money", width.name);
    });

    test("learning", async ({ page }) => {
      await openStreet(page);
      if (await page.locator("#more-menu").isHidden()) await press(page, page.locator("#more"), isPhone);
      await press(page, page.locator("#learning"), isPhone);
      await expect(page.locator(".sheet:not([hidden])")).toBeVisible();
      await count(page, "learning", width.name);
    });

    test("mail", async ({ page }) => {
      await openStreet(page);
      await press(page, page.locator("#mailbox"), isPhone);
      await expect(page.locator("#mail-sheet")).toBeVisible();
      await count(page, "mail", width.name);
    });

    test("school: the crew's board", async ({ page }) => {
      await openStreet(page);
      await press(page, page.getByRole("button", { name: "Whiteboard: the crew's goals" }), isPhone);
      await expect(page.locator(".sheet:not([hidden])")).toBeVisible();
      await count(page, "school", width.name);
    });

    test("the hall", async ({ page }) => {
      await openStreet(page);
      await press(page, page.getByRole("button", { name: "Community hall" }), isPhone);
      await expect(page.locator("#hall")).toBeVisible();
      await count(page, "hall", width.name);
    });
  });
}
