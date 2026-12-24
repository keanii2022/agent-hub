import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, REPO, type BootedHub } from "../break-phone/boot";
import { drawnBoxes, PAGE, watchProblems, type Drawn } from "./stage-kit";

// The fidget toys (step 180): a project's object, up close, can be pulled, spun and poked. What matters most is what
// that must never do: send anything, open anything or close the room. Uses the made models from OBJECT_GLBS=<folder>,
// or this copy's own data/objects, and the glass letter block where there are none.

const MODELS = process.env.OBJECT_GLBS ?? join(REPO, "data", "objects");
/** The test browser draws a frame every 250ms (stage.js FRAME_GAP_MS), so give each look a few frames. */
const FRAMES_MS = 900;
const EMPTY = { x: 24, y: 130 };
let hub: BootedHub;

type Toy = { project: string; kind: string; awake: boolean; fingers: number; yaw: number; pull?: number; stretch?: number };

test.use({ ...iPhone15 });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

const toyOf = (page: Page) => page.evaluate(() => (window as unknown as { __play: { state: () => Toy[] } }).__play.state().find((toy) => toy.project === "boxcutter")!);
const boxOf = async (page: Page): Promise<Drawn> => (await drawnBoxes(page)).find((thing) => thing.kind === "project" && thing.name === "boxcutter")!;

async function openBox(page: Page): Promise<Drawn> {
  const model = join(MODELS, "boxcutter.glb");
  await page.route("**/api/objects/boxcutter.glb*", (route) => route.fulfill({ body: readFileSync(model), contentType: "model/gltf-binary" }));
  await page.route("**/api/ring", async (route) => {
    const answer = await (await route.fetch()).json();
    answer.ring = answer.ring.map((entry: { project: string }) => ({ ...entry, object: entry.project === "boxcutter" && existsSync(model) ? "/api/objects/boxcutter.glb" : null }));
    return route.fulfill({ json: answer });
  });
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 30_000 });
  await page.locator(".label", { hasText: "boxcutter" }).evaluate((label) => (label as HTMLElement).click());
  await expect(page.locator("#focus")).toBeVisible();
  let before = await boxOf(page);
  // It flies to the front: wait until it has stopped there.
  await expect
    .poll(async () => {
      await page.waitForTimeout(FRAMES_MS);
      const now = await boxOf(page);
      const moved = Math.abs(now.top - before.top) + Math.abs(now.bottom - before.bottom);
      before = now;
      return moved;
    }, { timeout: 20_000 })
    .toBeLessThan(6);
  return before;
}

type Spot = { x: number; y: number; id?: number };
const spotIn = (box: Drawn, across = 0.5, down = 0.5): Spot => ({ x: box.left + (box.right - box.left) * across, y: box.top + (box.bottom - box.top) * down });

/** Real touches, so the page sees what a finger sends. */
async function fingers(page: Page) {
  const wire = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", spots: Spot[]) => wire.send("Input.dispatchTouchEvent", { type, touchPoints: spots.map((spot, id) => ({ id, ...spot })) });
  return {
    send,
    tap: async (spot: Spot) => {
      await send("touchStart", [spot]);
      await send("touchEnd", []);
    },
    drag: async (from: Spot, to: Spot) => {
      await send("touchStart", [from]);
      for (let step = 1; step <= 10; step += 1) await send("touchMove", [{ x: from.x + ((to.x - from.x) * step) / 10, y: from.y + ((to.y - from.y) * step) / 10 }]);
    },
  };
}

test("H1: pulling, spinning, squeezing and poking a toy sends nothing, opens nothing and leaves the room open", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = watchProblems(page);
  const sent: string[] = [];
  page.on("request", (request) => sent.push(`${request.method()} ${new URL(request.url()).pathname}`));
  const box = await openBox(page);
  const address = page.url();
  // What opening the page and the room asks for; from here on it may only ask for those same things again.
  const ownReads = new Set(sent.splice(0));
  const finger = await fingers(page);

  await finger.tap(spotIn(box));
  await page.waitForTimeout(FRAMES_MS);
  expect((await toyOf(page)).awake).toBe(true);
  await finger.drag(spotIn(box, 0.7, 0.6), spotIn(box, 1.5, 0.3));
  await page.waitForTimeout(FRAMES_MS);
  await finger.send("touchEnd", []);
  await finger.drag(spotIn(box, 0.95), spotIn(box, 0));
  await finger.send("touchEnd", []);
  const [left, right] = [spotIn(box, 0.3), spotIn(box, 0.7)];
  await finger.send("touchStart", [left]);
  await finger.send("touchStart", [left, right]);
  for (let step = 1; step <= 6; step += 1) await finger.send("touchMove", [{ x: left.x - step * 7, y: left.y }, { x: right.x + step * 7, y: right.y }]);
  await page.waitForTimeout(FRAMES_MS);
  await finger.send("touchEnd", []);
  for (let taps = 0; taps < 4; taps += 1) await finger.tap(spotIn(box, 0.4 + taps * 0.05));
  await page.waitForTimeout(FRAMES_MS);

  expect(sent.filter((each) => !each.startsWith("GET ")), "nothing but reads").toEqual([]);
  expect(sent.filter((each) => !ownReads.has(each)), "only the reads the page makes anyway").toEqual([]);
  await expect(page.locator("#focus")).toBeVisible();
  await expect(page.locator("#focus-name")).toHaveText(/boxcutter/i);
  expect(page.url()).toBe(address);
  expect((await toyOf(page)).fingers).toBe(0);
  expect(problems).toEqual([]);
});

test("a drag moves the toy, it springs back and goes to sleep", async ({ page }) => {
  test.setTimeout(90_000);
  const box = await openBox(page);
  expect((await toyOf(page)).awake).toBe(false);
  const finger = await fingers(page);
  await finger.drag(spotIn(box), spotIn(box, 1.4, 0.4));
  await page.waitForTimeout(FRAMES_MS);
  const held = await toyOf(page);
  expect(held).toMatchObject({ awake: true, fingers: 1 });
  expect((held.pull ?? 0) + Math.abs(held.yaw)).toBeGreaterThan(0.1);
  await finger.send("touchEnd", []);
  await expect.poll(async () => (await toyOf(page)).awake, { timeout: 30_000 }).toBe(false);
  const rested = await toyOf(page);
  expect(rested.yaw).toBe(0);
  if (rested.kind === "box") expect(rested).toMatchObject({ pull: 0, stretch: 1 });
});

test("lifting one of two fingers leaves the other one playing", async ({ page }) => {
  test.setTimeout(90_000);
  const box = await openBox(page);
  const finger = await fingers(page);
  const [left, right] = [spotIn(box, 0.3), spotIn(box, 0.7)];
  await finger.send("touchStart", [left]);
  await finger.send("touchStart", [left, right]);
  await page.waitForTimeout(FRAMES_MS);
  expect((await toyOf(page)).fingers).toBe(2);
  await finger.send("touchEnd", [left]);
  await page.waitForTimeout(FRAMES_MS);
  const before = await toyOf(page);
  expect(before.fingers).toBe(1);
  for (let step = 1; step <= 8; step += 1) await finger.send("touchMove", [{ x: right.x + step * 10, y: right.y - step * 4, id: 1 }]);
  await page.waitForTimeout(FRAMES_MS);
  const after = await toyOf(page);
  expect(after.fingers).toBe(1);
  expect(Math.abs((after.pull ?? 0) - (before.pull ?? 0)) + Math.abs((after.stretch ?? 1) - (before.stretch ?? 1)) + Math.abs(after.yaw - before.yaw)).toBeGreaterThan(0.05);
  await finger.send("touchEnd", []);
  await expect(page.locator("#focus")).toBeVisible();
});

test("a tap on empty space still closes the room, even right after playing", async ({ page }) => {
  test.setTimeout(90_000);
  const box = await openBox(page);
  const finger = await fingers(page);
  await finger.drag(spotIn(box), spotIn(box, 1.3));
  await finger.send("touchEnd", []);
  await expect(page.locator("#focus")).toBeVisible();
  await finger.tap(EMPTY);
  await expect(page.locator("#focus")).toBeHidden({ timeout: 10_000 });
  await expect.poll(async () => (await toyOf(page)).awake, { timeout: 30_000 }).toBe(false);
});

test("on the stage itself a swipe still turns the ring and a tap still opens a project", async ({ page }) => {
  test.setTimeout(90_000);
  await openBox(page);
  const finger = await fingers(page);
  await finger.tap(EMPTY);
  await expect(page.locator("#focus")).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(FRAMES_MS * 2);
  const before = await boxOf(page);
  const from = spotIn(before);
  await finger.drag(from, { x: from.x + 110, y: from.y });
  await finger.send("touchEnd", []);
  await page.waitForTimeout(FRAMES_MS);
  await expect(page.locator("#focus")).toBeHidden();
  expect((await toyOf(page)).awake, "the toy only wakes up close").toBe(false);
  expect(Math.abs((await boxOf(page)).left - before.left)).toBeGreaterThan(10);
  await page.waitForTimeout(FRAMES_MS * 3);
  await finger.tap(spotIn(await boxOf(page)));
  await expect(page.locator("#focus")).toBeVisible();
});

test.describe("with reduced motion on", () => {
  test.use({ reducedMotion: "reduce" } as never);
  test("a poke and a flick move nothing on their own", async ({ page }) => {
    test.setTimeout(90_000);
    const box = await openBox(page);
    const finger = await fingers(page);
    await finger.tap(spotIn(box));
    await finger.drag(spotIn(box, 0.95), spotIn(box, 0.2));
    await finger.send("touchEnd", []);
    let furthest = 0;
    for (let look = 0; look < 6; look += 1) {
      await page.waitForTimeout(260);
      furthest = Math.max(furthest, Math.abs((await toyOf(page)).yaw));
    }
    expect(furthest).toBeLessThan(0.01);
    await expect.poll(async () => (await toyOf(page)).awake, { timeout: 30_000 }).toBe(false);
  });
});
