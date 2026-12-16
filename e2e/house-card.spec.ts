import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, PHONE_PROJECT, type BootedHub } from "./break-phone/boot";

// Step 140: tapping a house opens one calm card (where it's at, last built,
// next up, steps, days, sessions, done means), the chat right under it. The
// real phone server on an invented hub whose house has a plan, a git history
// and Claude Code sessions. CARD_SHOTS=<folder> saves a picture at each width.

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

const BARE_HOUSE = "bare-lot";
let hub: BootedHub;

function git(folder: string, args: string[], date?: string): void {
  const dated = date === undefined ? {} : { GIT_AUTHOR_DATE: `${date}T12:00:00`, GIT_COMMITTER_DATE: `${date}T12:00:00` };
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: folder, stdio: "ignore", env: { ...process.env, ...dated } });
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub([BARE_HOUSE]);
  const folder = join(hub.root, "Projects", PHONE_PROJECT);
  writeFileSync(join(folder, "PLAN.md"), PLAN);
  git(folder, ["init", "-q"]);
  for (const [date, subject] of [["2026-11-01", "Step 1: shop page"], ["2026-11-03", "Step 2: cart"]]) {
    writeFileSync(join(folder, "log.txt"), `${subject}\n`, { flag: "a" });
    git(folder, ["add", "-A"]);
    git(folder, ["commit", "-q", "-m", subject], date);
  }
  const sessions = join(hub.root, "claude-home", "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(sessions, { recursive: true });
  for (const name of ["a", "b", "c"]) writeFileSync(join(sessions, `${name}.jsonl`), "{}\n");
});
test.afterAll(async () => hub?.close());

async function openHouse(page: Page, touch: boolean, project = PHONE_PROJECT): Promise<void> {
  await page.goto(hub.pairLink);
  const house = page.getByRole("button", { name: new RegExp(`^${project}: `) });
  await expect(house).toBeVisible();
  if (touch) await house.tap();
  else await house.click();
  await expect(page.locator("#house-name")).toHaveText(project);
}

async function checkCard(page: Page): Promise<void> {
  const card = page.getByRole("region", { name: "Where it's at" });
  await expect(card.locator(".hc-where")).toHaveText("Building step 3, Checkout.");
  await expect(card.locator(".hc-number")).toHaveText(["2/5", /^\d+ days$/, "3"]);
  await expect(card.locator(".hc-stat .hc-label").nth(1)).toHaveText("2 active");
  await expect(card.locator(".hc-last")).toContainText("Step 2: cart");
  await expect(card.locator(".hc-step-name")).toHaveText(["Checkout", "Receipts", "Gift cards"]);
  await expect(card.locator(".hc-done")).toHaveText("a stranger buys a kite on a phone in under a minute.");
  // The chat sits right under the card, and the old status strip is gone.
  const [cardBox, logBox] = await Promise.all([card.boundingBox(), page.locator("#log").boundingBox()]);
  expect(logBox!.y).toBeGreaterThanOrEqual(cardBox!.y + cardBox!.height);
  await expect(page.locator("#status")).toBeHidden();
}

async function shoot(page: Page, name: string): Promise<void> {
  const folder = process.env.CARD_SHOTS;
  if (folder) await page.screenshot({ path: join(folder, `result-${name}.png`) });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test("tap a house, see where it's at, then the chat; typing folds the card; rare buttons sit behind more", async ({ page }) => {
    await openHouse(page, true);
    await checkCard(page);
    await shoot(page, "phone");

    for (const target of await page.locator("#chat button:visible").all()) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    await expect(page.getByRole("button", { name: /^Make space/ })).toBeHidden();
    await page.locator("#house-more").tap();
    await expect(page.locator("#house-menu")).toBeVisible();
    await shoot(page, "phone-more");
    await page.getByRole("button", { name: "Plan details" }).tap();
    await expect(page.locator("#details")).toBeVisible();
    await expect(page.locator("#house-menu")).toBeHidden();

    await page.getByRole("textbox", { name: "Message to the crew" }).tap();
    await expect(page.locator(".hc-body")).toBeHidden();
    await expect(page.locator(".hc-where")).toBeVisible();
    await page.locator(".hc-head").tap();
    await expect(page.locator(".hc-body")).toBeVisible();
  });

  test("a house with no plan, git or sessions says each piece is missing", async ({ page }) => {
    await openHouse(page, true, BARE_HOUSE);
    const card = page.getByRole("region", { name: "Where it's at" });
    await expect(card.locator(".hc-where")).toHaveText("No plan steps found in PLAN.md.");
    await expect(card.locator(".hc-number")).toHaveText(["–", "–", "0"]);
    await expect(card.locator(".hc-part .hc-missing")).toHaveText(["No commits yet.", "No plan steps found.", /^Not written down yet/]);
    await shoot(page, "phone-missing");
  });
});

test.describe("on a desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("click a house and the same card shows", async ({ page }) => {
    await openHouse(page, false);
    await checkCard(page);
    await shoot(page, "desktop");
  });
});
