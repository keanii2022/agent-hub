import { expect, test, type Page } from "@playwright/test";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, REPO, type BootedHub } from "./break-phone/boot";

// Step 141, end to end on the real phone server with the fake claude: one tap
// opens the hall, a hall message posts once and gets its reply, the composer is
// one field + mic + send with the rest behind More, and the heart opens the
// hub's workshop, whose "Fix this" starts agent-hub's chat. Screenshots of each
// land in the main checkout's docs/references/stage4/141/ (git-excluded) for review.

const SHOTS = join(REPO, "..", "..", "..", "docs", "references", "stage4", "141");
const WIDTHS = [
  { name: "phone", use: { ...iPhone15, viewport: { width: 390, height: 844 } } },
  { name: "desktop", use: { viewport: { width: 1280, height: 860 }, hasTouch: false, isMobile: false } },
];

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["approval-desk"]);
  const data = join(hub.root, "data");
  mkdirSync(data, { recursive: true });
  const at = new Date(Date.now() - 60 * 60_000).toISOString();
  appendFileSync(join(data, "hub-log.jsonl"), `${JSON.stringify({ at, kind: "run_finished", project: "kite", job: "clock parallel", outcome: "failed", error: "Error: spawn claude ENOENT" })}\n`);
  // One report per width, so each width ticks off its own.
  for (const [index, width] of WIDTHS.entries()) {
    const reportedAt = new Date(Date.now() - (2 + index) * 60 * 60_000).toISOString();
    appendFileSync(join(data, "issues.jsonl"), `${JSON.stringify({ at: reportedAt, text: `The ${width.name} street looks blank`, screen: "home", recent: [] })}\n`);
  }
});
test.afterAll(async () => hub?.close());

const press = (page: Page, name: string | RegExp, isPhone: boolean) => (isPhone ? page.getByRole("button", { name, exact: typeof name === "string" }).tap() : page.getByRole("button", { name, exact: typeof name === "string" }).click());

for (const width of WIDTHS) {
  test.describe(width.name, () => {
    test.use(width.use);
    const isPhone = width.name === "phone";

    test("one tap opens the hall, a message posts once, and More holds the rest", async ({ page }) => {
      await page.goto(hub.pairLink);
      const hallHouse = page.getByRole("button", { name: "Community hall" });
      await expect(hallHouse).toBeVisible();
      await press(page, "Community hall", isPhone);
      await expect(page.locator("#hall")).toBeVisible({ timeout: 1000 });

      const composer = page.locator("#hall-composer");
      await expect(composer.locator("button:visible")).toHaveCount(3);
      await expect(composer.getByRole("button", { name: "More" })).toBeVisible();
      await expect(composer.getByRole("button", { name: "Call the crew" })).toBeVisible();

      const words = `hello hall from the ${width.name}`;
      await page.getByRole("textbox", { name: "Message to the hall" }).fill(words);
      await press(page, "Send to the hall", isPhone);
      await press(page, "Send to the hall", isPhone);
      await expect(page.locator("#hall-log .turn.agent").last()).toContainText(`You said: ${words}`, { timeout: 15_000 });
      await expect(page.locator("#hall-talking")).toBeHidden({ timeout: 15_000 });
      await expect(page.locator("#hall-log .turn.you", { hasText: words })).toHaveCount(1);
      await page.screenshot({ path: join(SHOTS, `result-hall-${width.name}.png`) });

      await press(page, "More", isPhone);
      const menu = page.locator("#hall-menu");
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("button", { name: "Add a picture" })).toBeVisible();
      await expect(menu.getByRole("button", { name: "Notes" })).toBeVisible();
      await page.screenshot({ path: join(SHOTS, `result-more-${width.name}.png`) });
      await press(page, "Notes", isPhone);
      await expect(page.locator("#hall-panel")).toContainText("No notes yet");
    });

    test("the heart opens the workshop, and Fix this starts agent-hub's chat", async ({ page }) => {
      await page.goto(hub.pairLink);
      const heart = page.getByRole("button", { name: "Workshop: what's broken in the hub" });
      await expect(heart).toBeVisible();
      await press(page, "Workshop: what's broken in the hub", isPhone);
      const sheet = page.getByRole("dialog", { name: "Workshop" });
      await expect(sheet).toBeVisible();
      const item = sheet.locator(".ws-item").first();
      await expect(item).toContainText("A clock parallel failed (kite)");
      await expect(item).toContainText("spawn claude ENOENT");
      await expect(sheet.getByRole("textbox", { name: "Something's off?" })).toBeVisible();
      await sheet.locator(".ws-card").evaluate((card) => Promise.all(card.getAnimations().map((rise) => rise.finished)));
      await page.screenshot({ path: join(SHOTS, `result-workshop-${width.name}.png`) });

      await (isPhone ? item.getByRole("button", { name: /^Fix this/ }).tap() : item.getByRole("button", { name: /^Fix this/ }).click());
      await expect(sheet).toBeHidden();
      await expect(page.locator("#house-name")).toHaveText("agent-hub");
      await expect(page.locator("#log .turn.agent").last()).toContainText("From the workshop", { timeout: 15_000 });
    });

    test("the owner ticks their own report off as fixed in the workshop", async ({ page }) => {
      await page.goto(hub.pairLink);
      await press(page, "Workshop: what's broken in the hub", isPhone);
      const sheet = page.getByRole("dialog", { name: "Workshop" });
      const report = sheet.locator(".ws-item", { hasText: `The ${width.name} street looks blank` });
      await expect(report).toBeVisible();
      await page.screenshot({ path: join(SHOTS, `result-workshop-report-${width.name}.png`) });
      const tick = report.getByRole("button", { name: /^Tick off as fixed/ });
      await (isPhone ? tick.tap() : tick.click());
      await expect(report).toHaveCount(0);
      await expect(sheet.locator(".ws-said")).toBeEmpty();
    });
  });
}
