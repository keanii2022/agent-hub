import { expect, test, type Page } from "@playwright/test";
import { DONE_NOTES } from "../../phone/chat-look.js";
import { PHONE_PROJECT, bootHub, iPhone15, iPhone15Landscape, iPhoneSE, type BootedHub } from "./boot";
import { agentSaid, house, mockHub, readOf } from "./mocked";

// Step 61k: the whole street fits the screen, so home never scrolls with up to
// six houses; inside a house a strip shows the crew at work, and a "done"
// chime rings once when a turn ends.

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
});
test.afterAll(async () => hub?.close());

const NAMES = ["bakery", "rocket", "kite-shop", "garden", "library", "agent-hub"];
const street = (count: number) => NAMES.slice(0, count).map((name, at) => house(name, at === 0 ? "needs-you" : at === 1 ? "working" : "idle", { done: at * 2, total: 10 }));

/** Everything on home that would need a scroll, or that hides under the bar, or that's too small to tap. */
function homeProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const root = document.documentElement;
    if (root.scrollHeight > innerHeight + 0.5) problems.push(`page scrolls: ${root.scrollHeight} > ${innerHeight}`);
    const list = document.getElementById("houses")!;
    if (list.scrollHeight > list.clientHeight + 0.5) problems.push(`street scrolls: ${list.scrollHeight} > ${list.clientHeight}`);
    const street = document.getElementById("street")!.getBoundingClientRect();
    const bar = document.getElementById("road")!.getBoundingClientRect();
    for (const button of document.querySelectorAll<HTMLElement>(".house")) {
      const box = button.getBoundingClientRect();
      const sign = button.querySelector(".sign")!.getBoundingClientRect();
      const name = button.dataset.project;
      if (box.width < 44 || box.height < 44) problems.push(`${name} is ${box.width}x${box.height}`);
      if (box.top < street.top - 0.5) problems.push(`${name} starts above the street`);
      if (sign.bottom > bar.top + 0.5 || box.bottom > bar.top + 0.5) problems.push(`${name} hides under the bar (${Math.round(sign.bottom)}, ${Math.round(box.bottom)} > ${bar.top})`);
      if (box.right > innerWidth + 0.5 || box.left < -0.5) problems.push(`${name} runs off the side`);
      const badge = button.querySelector<HTMLElement>(".badge");
      if (badge !== null && badge.textContent !== "") {
        const mark = badge.getBoundingClientRect();
        if (mark.top < street.top - 0.5 || mark.bottom > bar.top) problems.push(`${name}'s badge is off the street`);
        if (mark.left < box.left - 0.5 || mark.right > box.right + 0.5) problems.push(`${name}'s badge left its house`);
      }
    }
    return problems;
  });
}

const SIZES = {
  "390x844": { ...iPhone15, viewport: { width: 390, height: 844 } },
  "375x667": { ...iPhoneSE, viewport: { width: 375, height: 667 } },
  "844x390": { ...iPhone15Landscape, viewport: { width: 844, height: 390 } },
} as const;

for (const [size, device] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use(device);
    for (const count of [5, 6]) {
      test(`${count} houses fit without scrolling`, async ({ page }) => {
        await mockHub(page, street(count));
        await page.goto(hub.origin);
        await expect(page.locator(".house")).toHaveCount(count);
        await expect(page.locator('.house[data-project="bakery"] .badge')).toHaveText("!");
        await expect.poll(() => homeProblems(page)).toEqual([]);
      });
    }
  });
}

test.describe("inside a house", () => {
  test.use(iPhone15);

  test("the strip shows working, needs you and done from the fake claude", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(hub.pairLink);
    await page.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}: `) }).tap();
    const strip = page.locator("#workshop");
    await expect(strip).toHaveAttribute("data-state", "idle");
    await expect(strip.locator("canvas")).toBeVisible();
    const field = page.getByRole("textbox", { name: "Message to the crew" });

    await field.fill("slow one");
    await page.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(strip).toHaveAttribute("data-state", "working");
    await expect(page.locator("#answering")).toContainText("is working");
    await expect(strip.locator(".done-tag")).toBeHidden();
    await page.locator("#stop").tap();
    await expect(strip).toHaveAttribute("data-state", "idle", { timeout: 10_000 });
    await expect(strip.locator(".done-tag")).toBeHidden();

    await field.fill("a quick one");
    await page.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(strip).toHaveAttribute("data-state", "done", { timeout: 10_000 });
    await expect(strip.locator(".done-tag")).toHaveText("Done");
    await expect(page.locator("#answering")).toContainText("is done");
    await expect(strip).toHaveAttribute("data-state", "idle", { timeout: 8_000 });
    await expect(strip.locator(".done-tag")).toBeHidden();

    await field.fill("read the plan");
    await page.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(strip).toHaveAttribute("data-state", "needs-you");
    await page.getByRole("button", { name: "Allow", exact: true }).tap();
    await expect(strip).toHaveAttribute("data-state", "done");
  });

  test("reduced motion: a still pose per state, and the Done tag still shows", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const turns = [{ who: "you" as const, text: "go" }];
    await mockHub(page, street(5), { rocket: readOf("rocket", { turns, running: true, answering: { agent: "hexx", display: "Hexx" } }) });
    await page.goto(`${hub.origin}/#rocket`);
    const strip = page.locator("#workshop");
    await expect(strip).toHaveAttribute("data-state", "working");
    const pixels = () => strip.locator("canvas").evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await page.waitForTimeout(500);
    const first = await pixels();
    await page.waitForTimeout(600);
    expect((await pixels()) === first, "the working pose stands still").toBe(true);
    await mockHub(page, street(5), { rocket: readOf("rocket", { turns: [...turns, agentSaid("Done.")] }) });
    await expect(strip.locator(".done-tag")).toBeVisible();
    expect((await pixels()) === first, "the done pose differs from working").toBe(false);
  });

  test("the done chime rings once a finished turn, never on load or while hidden", async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => {
      const heard: number[] = [];
      (window as unknown as { __heard: number[] }).__heard = heard;
      const Real = window.AudioContext;
      window.AudioContext = class extends Real {
        createOscillator() {
          const tone = super.createOscillator();
          const start = tone.start.bind(tone);
          const set = tone.frequency.setValueAtTime.bind(tone.frequency);
          let from = 0;
          tone.frequency.setValueAtTime = (value: number, at: number) => {
            from = value;
            return set(value, at);
          };
          tone.start = (...args: Parameters<OscillatorNode["start"]>) => {
            heard.push(from);
            start(...args);
          };
          return tone;
        }
      };
    });
    const heard = () => page.evaluate(() => (window as unknown as { __heard: number[] }).__heard.slice());
    const doneChime = DONE_NOTES.map((note: { from: number }) => note.from);
    const turns = [{ who: "you" as const, text: "go" }, agentSaid("Finished earlier.")];
    const finished = readOf("rocket", { turns });
    const running = readOf("rocket", { turns: [...turns, { who: "you" as const, text: "again" }], running: true, answering: { agent: "hexx", display: "Hexx" } });
    const finishedAgain = readOf("rocket", { turns: [...turns, { who: "you" as const, text: "again" }, agentSaid("Done again.")] });

    // Opened on a turn that already finished: silent, even after a tap unlocks sound.
    await mockHub(page, street(5), { rocket: finished });
    await page.goto(`${hub.origin}/#rocket`);
    await expect(page.locator("#workshop")).toHaveAttribute("data-state", "idle");
    await page.locator("#log").tap({ position: { x: 4, y: 4 } });
    await page.waitForTimeout(2500);
    expect(await heard()).toEqual([]);

    // A turn runs and finishes in view: the chime, once.
    await mockHub(page, street(5), { rocket: running });
    await expect(page.locator("#workshop")).toHaveAttribute("data-state", "working");
    await mockHub(page, street(5), { rocket: finishedAgain });
    await expect(page.locator("#workshop .done-tag")).toBeVisible();
    await expect.poll(heard).toEqual(doneChime);
    await page.waitForTimeout(4500);
    expect(await heard()).toEqual(doneChime);

    // A turn that finishes while the page is hidden stays quiet, then and after.
    await mockHub(page, street(5), { rocket: running });
    await expect(page.locator("#workshop")).toHaveAttribute("data-state", "working");
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await mockHub(page, street(5), { rocket: finishedAgain });
    await expect(page.locator("#workshop")).not.toHaveAttribute("data-state", "working", { timeout: 15_000 });
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(2500);
    expect(await heard()).toEqual(doneChime);
  });

  test("the crew member types in their colour, their reply springs in, and they listen while you type", async ({ page }) => {
    const hexx = { agent: "hexx", display: "Hexx" };
    const asked = [{ who: "you" as const, text: "go" }, agentSaid("Earlier."), { who: "you" as const, text: "again" }];
    await mockHub(page, street(5), { rocket: readOf("rocket", { turns: asked, running: true, answering: hexx }) });
    await page.goto(`${hub.origin}/#rocket`);
    const typing = page.locator("#log .turn.typing");
    await expect(typing).toBeVisible();
    await expect(typing).toContainText("Hexx");
    await expect(typing.locator(".typing-dots i")).toHaveCount(3);
    await expect(page.locator("#log .turn[data-fresh]")).toHaveCount(0);

    // Their first words land while they're still going: the bubble takes the words, the dots ride under them, and only it springs in.
    await mockHub(page, street(5), { rocket: readOf("rocket", { turns: [...asked, agentSaid("Halfway there.")], running: true, answering: hexx }) });
    await expect(typing).toHaveCount(0);
    const newest = page.locator("#log .turn.agent").last();
    await expect(newest).toContainText("Halfway there.");
    await expect(newest).toHaveAttribute("data-fresh", "yes");
    await expect(newest.locator(".typing-dots")).toBeVisible();
    await expect(page.locator("#log .turn[data-fresh]")).toHaveCount(1);

    // Done, and you start typing back: they listen.
    await mockHub(page, street(5), { rocket: readOf("rocket", { turns: [...asked, agentSaid("Halfway there.")], answering: null, lastAgent: hexx }) });
    await expect(page.locator("#log .typing-dots")).toHaveCount(0);
    await page.locator("#field").fill("one more thing");
    await expect(page.locator("#answering .name")).toHaveText("Hexx is listening");
    await page.locator("#field").fill("");
    await expect(page.locator("#answering .name")).not.toHaveText("Hexx is listening");
  });
});

test.describe("typing in a house", () => {
  test.use(iPhone15);
  test("the text box glows in the village band as the owner types, then settles", async ({ page }) => {
    await mockHub(page, street(5), { rocket: readOf("rocket", { turns: [] }) });
    await page.goto(`${hub.origin}/#rocket`);
    const composer = page.locator("#composer");
    const field = page.locator("#field");
    await field.click();
    await expect(composer).not.toHaveAttribute("data-typing", "yes");
    const borderBefore = await field.evaluate((box) => getComputedStyle(box).borderTopColor);
    await field.pressSequentially("hi crew", { delay: 40 });
    await expect(composer).toHaveAttribute("data-typing", "yes");
    expect(await field.evaluate((box) => getComputedStyle(box).borderTopColor)).not.toBe(borderBefore);
    await expect(composer).not.toHaveAttribute("data-typing", "yes", { timeout: 2000 });
  });

  test("Enter sends, and Make space clears the screen with the talk still a scroll up", async ({ page }) => {
    const sent: unknown[] = [];
    const turns = [{ who: "you" as const, text: "go" }, agentSaid("Finished earlier.")];
    await mockHub(page, street(5), { rocket: readOf("rocket", { turns }) }, (_, body) => {
      if (body !== null) sent.push(body);
      return { sent: true, answered: true };
    });
    await page.goto(`${hub.origin}/#rocket`);
    await page.locator("#field").fill("hi crew");
    await page.locator("#field").press("Enter");
    await expect.poll(() => sent.length).toBe(1);
    await page.locator("#field").fill("one");
    await page.locator("#field").press("Shift+Enter");
    await expect(page.locator("#field")).toHaveValue("one\n");
    expect(sent).toHaveLength(1);

    // Step 140: Make space sits behind the house's one "more".
    await page.locator("#house-more").tap();
    await page.getByRole("button", { name: /^Make space/ }).tap();
    const log = page.locator("#log");
    await expect(log.locator(".space")).toHaveCount(1);
    const [view, last] = await Promise.all([log.boundingBox(), log.locator(".turn").last().boundingBox()]);
    expect(last!.y + last!.height).toBeLessThanOrEqual(view!.y);
    await page.reload();
    await expect(page.locator("#log .space")).toHaveCount(1);
  });
});
