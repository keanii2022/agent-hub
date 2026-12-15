import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "./boot";

// Step 61b: the phone page's sounds and the kept volume. AudioContext is
// wrapped to count what gets made and played; nothing is heard.
test.use(iPhone15);

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["quiet", "loud", "muted"]);
});
test.afterAll(async () => hub?.close());

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const counts = { made: 0, started: 0 };
    (window as unknown as { __audio: typeof counts }).__audio = counts;
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor(...args: ConstructorParameters<typeof AudioContext>) {
        super(...args);
        counts.made += 1;
      }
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
});

const audio = (page: Page) => page.evaluate(() => (window as unknown as { __audio: { made: number; started: number } }).__audio);

async function sendWithoutTouching(page: Page, house: string, message: string): Promise<void> {
  const answer = await page.request.post(`${hub.origin}/api/houses/${house}/send`, { data: { message }, headers: { origin: hub.origin } });
  expect((await answer.json()).sent).toBe(true);
}


/** Volume lives in the street's "⋯" menu (step 76h): open it first when it's shut. */
async function tapVolume(page: Page) {
  if (await page.locator("#more-menu").isHidden()) await page.locator("#more").tap();
  await page.locator("#volume").tap();
}

test("nothing plays before a tap, even when a reply lands", async ({ page }) => {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await page.goto("about:blank");
  await page.goto(`${hub.origin}/#quiet`);
  await expect(page.locator("#house-name")).toHaveText("quiet");
  await sendWithoutTouching(page, "quiet", "first");
  await expect(page.locator(".turn.agent")).toContainText("You said: first");
  await sendWithoutTouching(page, "quiet", "second");
  await expect(page.locator(".turn.agent").last()).toContainText("You said: second");
  expect(await audio(page)).toEqual({ made: 0, started: 0 });
});

test("after a tap, a reply that lands plays its chime", async ({ page }) => {
  await page.goto(hub.pairLink);
  await page.locator(".house", { hasText: "loud" }).tap();
  await expect(page.locator("#house-name")).toHaveText("loud");
  await page.waitForTimeout(500);
  expect((await audio(page)).made).toBe(1);
  await sendWithoutTouching(page, "loud", "ding");
  await expect(page.locator(".turn.agent")).toContainText("You said: ding");
  await expect.poll(async () => (await audio(page)).started).toBeGreaterThan(0);
});

test("the volume button steps 50, 100, off, 50 and is kept across a reload", async ({ page }) => {
  await page.goto(hub.pairLink);
  const volume = page.locator("#volume");
  await expect(volume).toHaveAttribute("aria-label", "Sounds at 50%");
  await tapVolume(page);
  await expect(volume).toHaveAttribute("aria-label", "Sounds at 100%");
  await tapVolume(page);
  await expect(volume).toHaveAttribute("aria-label", "Sounds off");
  await page.reload();
  await expect(page.locator("#volume")).toHaveAttribute("aria-label", "Sounds off");
  expect(await page.evaluate(() => localStorage.getItem("agent-hub-chat-volume"))).toBe("0");
  await tapVolume(page);
  await expect(page.locator("#volume")).toHaveAttribute("aria-label", "Sounds at 50%");
});

test("a broken saved volume falls back to 50%, and a widget-style 30% steps on", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded") === null) {
      localStorage.setItem("agent-hub-chat-volume", "loud!");
      sessionStorage.setItem("seeded", "yes");
    }
  });
  await page.goto(hub.pairLink);
  await expect(page.locator("#volume")).toHaveAttribute("aria-label", "Sounds at 50%");
  await page.evaluate(() => localStorage.setItem("agent-hub-chat-volume", "30"));
  await page.reload();
  await expect(page.locator("#volume")).toHaveAttribute("aria-label", "Sounds at 30%");
  await tapVolume(page);
  await expect(page.locator("#volume")).not.toHaveAttribute("aria-label", "Sounds at 30%");
});

test("with sounds off, a reply after a tap plays nothing", async ({ page }) => {
  await page.goto(hub.pairLink);
  await tapVolume(page);
  await tapVolume(page);
  await expect(page.locator("#volume")).toHaveAttribute("aria-label", "Sounds off");
  // The open "⋯" menu now covers the street's houses; shut it before tapping one.
  await page.locator("#more").tap();
  await expect(page.locator("#more-menu")).toBeHidden();
  await page.locator(".house", { hasText: "muted" }).tap();
  const before = (await audio(page)).started;
  await sendWithoutTouching(page, "muted", "shh");
  await expect(page.locator(".turn.agent")).toContainText("You said: shh");
  await page.waitForTimeout(500);
  expect((await audio(page)).started).toBe(before);
});

// Fixed in 61c. Was: sounds unlock only on pointerdown, so someone using a keyboard (Enter on the volume button) never hears the preview.
test("Enter on the volume button with a keyboard plays the preview", async ({ page }) => {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await page.locator("#more").tap();
  await page.locator("#volume").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#volume")).toHaveAttribute("aria-label", "Sounds at 100%");
  expect((await audio(page)).started).toBeGreaterThan(0);
});
