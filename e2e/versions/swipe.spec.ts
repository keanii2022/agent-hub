import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { drawnBoxes, PAGE, px, RING, type Drawn } from "./stage-kit";

// Keani's bug (swipe-fix): "all the agents moved whenever i swiped anything". A swipe turns only what it starts on:
// the Hall turns the Hall, the classroom its own building (or nothing), a project the project ring. The crew and
// the camera hold still through all of it. Motion stays on, as on Keani's phone, so the crew's own slow wander is
// measured first over the same span and allowed for. Needs OBJECT_GLBS=<folder> with the made models.

const MODELS = process.env.OBJECT_GLBS ?? "";
/** How far a crew name may move from a swipe, beyond its own wander over the same time. */
const STILL_PX = 3;
const SWIPE_PX = 120;
/** The test browser draws a frame every 250ms (stage.js FRAME_GAP_MS), so give each read a couple of frames. */
const FRAMES_MS = 600;
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

async function openStage(page: Page): Promise<void> {
  const served = new Set<string>();
  await page.route("**/api/objects/*.glb", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    served.add(name.replace(/\.glb$/, ""));
    return route.fulfill({ body: readFileSync(join(MODELS, name)), contentType: "model/gltf-binary" });
  });
  await page.route("**/api/ring", async (route) => {
    const answer = await (await route.fetch()).json();
    answer.ring = answer.ring.map((entry: { project: string }) => ({ ...entry, object: RING.includes(entry.project) ? `/api/objects/${entry.project}.glb` : null }));
    return route.fulfill({ json: answer });
  });
  await page.route("**/api/crew-bodies", async (route) => {
    const answer = await (await route.fetch()).json();
    return route.fulfill({ json: { ...answer, hall: "/api/objects/hall.glb", classroom: "/api/objects/classroom.glb" } });
  });
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".label")).toHaveCount(3);
  await expect.poll(() => served.size, { timeout: 20_000 }).toBeGreaterThanOrEqual(4);
  // Past the entrance rise and the models settling in. Longer than that on purpose: the camera's idle sway
  // (stage.js drift, sin(t * 0.09)) starts at zero, so a swipe that stops the sway only shows once it has grown.
  await page.waitForTimeout(10_000);
}

type Spots = Record<string, { x: number; y: number }>;

/** Centre of every shown name of one kind, keyed by its words. */
function namesOf(page: Page, selector: string): Promise<Spots> {
  return page.locator(selector).evaluateAll((all) => {
    const found: Record<string, { x: number; y: number }> = {};
    for (const label of all) {
      const box = label.getBoundingClientRect();
      if ((label as HTMLElement).hidden || box.width === 0 || Number(getComputedStyle(label).opacity) < 0.2) continue;
      found[(label.textContent ?? "").trim()] = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }
    return found;
  });
}
const crewNames = (page: Page) => namesOf(page, ".tag:not(.hall-tag):not(.classroom-tag)");
const projectNames = (page: Page) => namesOf(page, ".label");

/** The biggest move of any name both reads share, and whose it was. */
function biggestMove(before: Spots, after: Spots): { who: string; moved: number } {
  let biggest = { who: "", moved: 0 };
  for (const [who, at] of Object.entries(before)) {
    const now = after[who];
    if (now === undefined) continue;
    const moved = Math.hypot(now.x - at.x, now.y - at.y);
    if (moved > biggest.moved) biggest = { who, moved };
  }
  return biggest;
}

/** A point on `thing` where the canvas itself takes the press: not under a name, not on any other drawn thing. */
async function spotOn(page: Page, thing: Drawn, others: Drawn[]): Promise<{ x: number; y: number } | null> {
  for (const down of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    for (const across of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const x = thing.left + (thing.right - thing.left) * across;
      const y = thing.top + (thing.bottom - thing.top) * down;
      if (others.some((other) => x >= other.left && x <= other.right && y >= other.top && y <= other.bottom)) continue;
      const onCanvas = await page.evaluate(([cx, cy]) => document.elementFromPoint(cx, cy)?.tagName === "CANVAS", [x, y]);
      if (onCanvas) return { x, y };
    }
  }
  return null;
}

/** Where a swipe starts: on a drawn thing's body when it has one on screen, else on its name. */
async function startOn(page: Page, kind: Drawn["kind"], nameSelector: string): Promise<{ x: number; y: number; on: string }> {
  const drawn = await drawnBoxes(page);
  const thing = drawn.find((each) => each.kind === kind);
  if (thing !== undefined) {
    // The crew stands in front of the Hall, so a Hall swipe must start on bare wall, not on someone.
    const others = drawn.filter((each) => each !== thing && (kind === "hall" || each.kind !== "hall"));
    const spot = await spotOn(page, thing, others);
    if (spot !== null) return { ...spot, on: `${kind} "${thing.name}" body` };
  }
  const name = (await page.locator(nameSelector).first().boundingBox())!;
  return { x: name.x + name.width / 2, y: name.y + name.height / 2, on: `${kind} name` };
}

type Swiped = { held: { who: string; moved: number }; after: { who: string; moved: number }; wander: { who: string; moved: number }; projectsMoved: number; on: string };

/** Measures the crew's own wander, then swipes from `start` and measures again while held and right after. */
async function swipe(page: Page, start: { x: number; y: number; on: string }): Promise<Swiped> {
  const wanderFrom = await crewNames(page);
  await page.waitForTimeout(FRAMES_MS * 2 + 200);
  const before = await crewNames(page);
  const wander = biggestMove(wanderFrom, before);
  const projectsBefore = await projectNames(page);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(start.x + (SWIPE_PX * step) / 6, start.y);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(FRAMES_MS);
  const held = biggestMove(before, await crewNames(page));
  await page.mouse.up();
  await page.waitForTimeout(FRAMES_MS);
  const after = biggestMove(before, await crewNames(page));
  const projectsMoved = biggestMove(projectsBefore, await projectNames(page)).moved;
  return { held, after, wander, projectsMoved, on: start.on };
}

function report(swiped: Swiped): string {
  return `from ${swiped.on}: crew moved ${px(swiped.held.moved)}px held (${swiped.held.who}), ${px(swiped.after.moved)}px after (${swiped.after.who}); own wander ${px(swiped.wander.moved)}px; projects moved ${px(swiped.projectsMoved)}px`;
}

function expectCrewStill(swiped: Swiped): void {
  const allowed = STILL_PX + swiped.wander.moved;
  console.log(report(swiped));
  expect.soft(swiped.held.moved, `crew held still while the swipe is held: ${report(swiped)}`).toBeLessThan(allowed);
  expect.soft(swiped.after.moved, `crew held still right after the swipe: ${report(swiped)}`).toBeLessThan(allowed);
}

test.describe("on a phone, a swipe moves only what it starts on", () => {
  test.use({ ...iPhone15 });
  test.skip(MODELS === "", "set OBJECT_GLBS to a folder of made models");

  test("swiping a crew figure leaves the other crew and the camera still", async ({ page }) => {
    await openStage(page);
    expectCrewStill(await swipe(page, await startOn(page, "member", ".tag:not(.hall-tag):not(.classroom-tag)")));
  });

  test("swiping a crew name leaves the crew still too", async ({ page }) => {
    await openStage(page);
    const name = (await page.locator(".tag:not(.hall-tag):not(.classroom-tag)").first().boundingBox())!;
    expectCrewStill(await swipe(page, { x: name.x + name.width / 2, y: name.y + name.height / 2, on: "crew name" }));
  });

  test("swiping the Hall turns the Hall, not the crew", async ({ page }) => {
    await openStage(page);
    expectCrewStill(await swipe(page, await startOn(page, "hall", ".hall-tag")));
  });

  test("swiping the classroom leaves the crew still", async ({ page }) => {
    await openStage(page);
    expectCrewStill(await swipe(page, await startOn(page, "classroom", ".classroom-tag")));
  });

  test("swiping a project turns the projects, and the crew stays put", async ({ page }) => {
    await openStage(page);
    const swiped = await swipe(page, await startOn(page, "project", ".label"));
    expectCrewStill(swiped);
    expect(swiped.projectsMoved, `the project ring turned: ${report(swiped)}`).toBeGreaterThan(15);
  });

  test("a plain tap on the Hall still opens the Hall", async ({ page }) => {
    await openStage(page);
    const drawn = await drawnBoxes(page);
    const hall = drawn.find((each) => each.kind === "hall")!;
    const spot = await spotOn(page, hall, drawn.filter((each) => each !== hall));
    expect(spot, "some bare wall of the Hall to tap").not.toBeNull();
    await page.mouse.click(spot!.x, spot!.y);
    await expect(page.locator("#focus-name")).toHaveText("Hall");
  });
});
