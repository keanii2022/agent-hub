import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, iPhoneSE, type BootedHub } from "./boot";
import { expectNoSidewaysOverflow, house, mockHub, readOf } from "./mocked";

// Step 61f: the home screen as a living street, one canvas under real house buttons.
test.use(iPhone15);

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
});
test.afterAll(async () => hub?.close());

const STREET = [
  { ...house("making", "working", { done: 49, total: 60 }), answering: { agent: "hexx", display: "Hexx" } },
  house("needy", "needs-you", { done: 3, total: 10 }),
  house("calm", "idle", { done: 12, total: 12 }),
  house("asleep", "dark"),
];

type StreetModule = { framesDrawn: () => number; crewSpotOf: (project: string) => { x: number; y: number } | null; setAway: (project: string, away: boolean) => void };
// The page's own copy of the module (one per URL), so these read the street that's drawing.
const STREET_FILE = "/phone/street.js";
const framesDrawn = (page: Page) => page.evaluate(async (file) => ((await import(file)) as StreetModule).framesDrawn(), STREET_FILE);

/** How many of the scene's pixels are painted: a blank canvas has none. */
const paintedPixels = (page: Page) =>
  page.locator("#scene").evaluate((canvas: HTMLCanvasElement) => {
    const pixels = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data ?? new Uint8ClampedArray();
    let painted = 0;
    for (let at = 3; at < pixels.length; at += 4) if (pixels[at] === 255) painted += 1;
    return painted / (pixels.length / 4);
  });

test("the street draws, crisp, with every house a named button that opens its chat", async ({ page }) => {
  await mockHub(page, STREET, { making: readOf("making", { running: true, answering: { agent: "hexx", display: "Hexx" }, turns: [{ who: "you", text: "go" }] }) });
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(4);
  await expect.poll(() => paintedPixels(page)).toBeGreaterThan(0.95);
  await expect(page.getByRole("button", { name: /^needy: needs you/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^making: working, Hexx answering/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^asleep: dark/ })).toBeVisible();
  await expect(page.locator('.house[data-light="needs-you"] .badge')).toHaveText("!");
  await expect(page.locator('.house[data-light="needs-you"] .badge')).toBeVisible();
  const crisp = await page.locator("#scene").evaluate((canvas: HTMLCanvasElement) => {
    const cssWidth = parseFloat(canvas.style.width);
    return { ratio: canvas.width / cssWidth, smoothing: canvas.getContext("2d")?.imageSmoothingEnabled };
  });
  expect(Number.isInteger(crisp.ratio)).toBe(true);
  expect(crisp.smoothing).toBe(false);
  for (const button of await page.locator(".house").all()) {
    const box = await button.boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole("button", { name: /^making: working/ }).tap();
  await expect(page.locator("#house-name")).toHaveText("making");
  await page.getByRole("button", { name: "Back to the houses" }).tap();
  await expect(page.locator(".house")).toHaveCount(4);
  await expect(page.locator("#street")).not.toHaveAttribute("data-opening", "yes");
});

test("a house opens from the keyboard too", async ({ page }) => {
  await mockHub(page, STREET);
  await page.goto(hub.origin);
  await page.getByRole("button", { name: /^calm: resting/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#house-name")).toHaveText("calm");
});

test("the loop sleeps while the street is out of sight", async ({ page }) => {
  await mockHub(page, STREET);
  await page.goto(hub.origin);
  await expect.poll(() => framesDrawn(page)).toBeGreaterThan(5);
  await page.getByRole("button", { name: /^calm: resting/ }).tap();
  await expect(page.locator("#house-name")).toHaveText("calm");
  await page.waitForTimeout(300);
  const hidden = await framesDrawn(page);
  await page.waitForTimeout(800);
  expect(await framesDrawn(page)).toBe(hidden);
});

test("under reduced motion the street draws a still scene and then no more frames", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockHub(page, STREET);
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(4);
  await expect.poll(() => paintedPixels(page)).toBeGreaterThan(0.95);
  await page.waitForTimeout(300);
  const settled = await framesDrawn(page);
  await page.waitForTimeout(1500);
  expect(await framesDrawn(page)).toBe(settled);
  // A tap opens the chat at once: no door swing, no zoom.
  await page.getByRole("button", { name: /^needy: needs you/ }).tap();
  await expect(page.locator("#house-name")).toHaveText("needy");
});

test("the knock's hooks: where a house's crew stands, and taking them off the street", async ({ page }) => {
  await mockHub(page, STREET);
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(4);
  const spots = await page.evaluate(async (file) => {
    const street = (await import(file)) as StreetModule;
    return { needy: street.crewSpotOf("needy"), asleep: street.crewSpotOf("asleep") };
  }, STREET_FILE);
  expect(spots.asleep).toBeNull();
  const button = await page.locator('.house[data-project="needy"]').boundingBox();
  expect(spots.needy?.x).toBeGreaterThan(button?.x ?? 0);
  expect(spots.needy?.x).toBeLessThan((button?.x ?? 0) + (button?.width ?? 0) + 30);
  const before = await framesDrawn(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(async (file) => ((await import(file)) as StreetModule).setAway("needy", true), STREET_FILE);
  await expect.poll(() => framesDrawn(page)).toBeGreaterThan(before);
});

test.describe("iPhone SE", () => {
  test.use(iPhoneSE);

  test("the street fits 320px with nothing sticking out, and scrolls to its last house", async ({ page }) => {
    await mockHub(page, Array.from({ length: 9 }, (_, at) => house(`house-${at}`, at === 0 ? "needs-you" : "working", { done: at, total: 8 })));
    await page.goto(hub.origin);
    await expect(page.locator(".house")).toHaveCount(9);
    await expectNoSidewaysOverflow(page);
    const last = page.locator(".house").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(page.locator("#road")).toBeInViewport();
  });
});
