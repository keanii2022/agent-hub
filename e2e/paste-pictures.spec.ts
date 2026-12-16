import { expect, test, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";
import { bootHub, iPhone15, PHONE_PROJECT, REPO, type BootedHub } from "./break-phone/boot";

// Step 144, end to end on the real phone server with the fake claude: three
// pictures pasted into the message box wait as thumbnails, one × takes one
// away, and Send carries the other two as one message that shows both and
// opens one big on a tap. Same for a house chat and the hall. Screenshots land
// in the main checkout's docs/references/stage4/144/ (git-excluded) for review.

const SHOTS = join(REPO, "..", "..", "..", "docs", "references", "stage4", "144");
const WIDTHS = [
  { name: "phone", use: { ...iPhone15, viewport: { width: 390, height: 844 } } },
  { name: "desktop", use: { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false } },
];

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
});
test.afterAll(async () => hub?.close());

/** Pastes `colours.length` real PNGs into `field`, the way Cmd+V or iPhone Paste hands them to the page. */
async function pastePictures(field: Locator, colours: string[]): Promise<void> {
  await field.evaluate(async (target, fills) => {
    const transfer = new DataTransfer();
    for (const [at, fill] of fills.entries()) {
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 900;
      const pen = canvas.getContext("2d")!;
      pen.fillStyle = fill;
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.fillStyle = "#fff";
      pen.font = "bold 360px sans-serif";
      pen.fillText(String(at + 1), 460, 600);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made!), "image/png"));
      transfer.items.add(new File([blob], `shot-${at + 1}.png`, { type: "image/png" }));
    }
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, colours);
}

const tap = (target: Locator, isPhone: boolean) => (isPhone ? target.tap() : target.click());

async function pasteRemoveSend(page: Page, isPhone: boolean, field: Locator, tray: Locator, words: string): Promise<void> {
  await field.focus();
  await pastePictures(field, ["#c0392b", "#2e86c1", "#28b463"]);
  await expect(tray.locator(".attached-picture")).toHaveCount(3);
  await expect(tray.getByRole("button", { name: "Remove picture 2" })).toBeVisible();
  await tap(tray.getByRole("button", { name: "Remove picture 2" }), isPhone);
  await expect(tray.locator(".attached-picture")).toHaveCount(2);
  await field.fill(words);
  await field.press("Enter");
  await expect(tray).toBeHidden({ timeout: 10_000 });
}

/** The two sent thumbnails show, and a tap opens one big; a tap on the big one closes it. */
async function seeTwoAndOpenOne(page: Page, isPhone: boolean, sent: Locator, name: string): Promise<void> {
  await expect(sent).toHaveCount(2, { timeout: 15_000 });
  for (const picture of await sent.all()) await expect(picture).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
  await page.screenshot({ path: join(SHOTS, `after-${name}-sent.png`) });
  await tap(sent.first(), isPhone);
  const big = page.locator(".picture-big");
  await expect(big).toBeVisible();
  await expect(big.locator("img")).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
  await page.screenshot({ path: join(SHOTS, `after-${name}-big.png`) });
  await tap(big, isPhone);
  await expect(big).toBeHidden();
}

for (const width of WIDTHS) {
  test.describe(width.name, () => {
    test.use(width.use);
    const isPhone = width.name === "phone";

    test("a house chat takes pasted pictures, drops one, and sends the other two as one message", async ({ page }) => {
      await page.goto(hub.pairLink);
      const house = page.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}: `) });
      await expect(house).toBeVisible();
      await tap(house, isPhone);
      await expect(page.locator("#house-name")).toHaveText(PHONE_PROJECT);
      const field = page.locator("#field");
      const tray = page.locator("#chat .attached");
      await field.focus();
      await pastePictures(field, ["#c0392b", "#2e86c1", "#28b463"]);
      await expect(tray.locator(".attached-picture")).toHaveCount(3);
      await page.screenshot({ path: join(SHOTS, `after-house-tray-${width.name}.png`) });
      await tap(tray.getByRole("button", { name: "Remove picture 2" }), isPhone);
      await expect(tray.locator(".attached-picture")).toHaveCount(2);
      await field.fill("these two");
      await field.press("Enter");
      await expect(tray).toBeHidden({ timeout: 10_000 });
      const mine = page.locator("#log .turn.you", { hasText: "these two" });
      // The log is drawn again while the reply streams in; wait for it to settle so the tap lands on one picture.
      await expect(page.locator("#log .turn.agent").last()).toContainText("these two", { timeout: 15_000 });
      await expect(page.locator("#stop")).toBeHidden({ timeout: 15_000 });
      await seeTwoAndOpenOne(page, isPhone, mine.locator(".sent-picture"), `house-${width.name}`);
    });

    test("the hall takes pasted pictures the same way", async ({ page }) => {
      await page.goto(`${hub.pairLink}`);
      await tap(page.getByRole("button", { name: "Community hall" }), isPhone);
      await expect(page.locator("#hall")).toBeVisible();
      const field = page.locator("#hall-field");
      const tray = page.locator("#hall-attached");
      await pasteRemoveSend(page, isPhone, field, tray, `two for the hall from the ${width.name}`);
      const mine = page.locator("#hall-log .turn.you", { hasText: `two for the hall from the ${width.name}` });
      await seeTwoAndOpenOne(page, isPhone, mine.locator(".hall-picture"), `hall-${width.name}`);
    });
  });
}
