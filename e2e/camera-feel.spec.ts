// How the widget's free camera (widget/camera.js) feels, in the close look, with
// the easing really running. The real widget lives in Übersicht's Safari web view,
// so its input is played the way Safari sends it: a trackpad pinch as gesture
// events or ctrl wheels (it zooms), a two-finger scroll as many small pixel wheels
// with a momentum tail (it walks the picture), a mouse wheel as big steps (it zooms).
// Every frame of the lens is sampled and checked for jumps, reversals, overshoot and stalls.
// Run it on its own with one worker: like e2e/widget-package.spec.ts it builds the widget package in beforeAll.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { HUB_DATABASE_PATH_VARIABLE, HUB_FROZEN_AT_VARIABLE } from "../lib/hub";
import { seedFixtureRecord } from "./fixture-village";
import { WIDGET_PACKAGE_FOLDER, buildWidgetPackage } from "../scripts/widget-build/package";
import { CREW_FILE_VARIABLE } from "../config/houses";
import { WIDGET_FOLDER_NAME, widgetChatCommand, widgetCommand, widgetDecideCommand, widgetHousesCommand, widgetRestartCommand, widgetRunCommand } from "../widget/install";
import { writeInventedCrew } from "../tests/hub/crew-fixture";
import { HUB_PLANS_FOLDER_VARIABLE } from "../lib/village/clipboard";
import { HUB_PROJECTS_FOLDERS_VARIABLE } from "../lib/hub/street-file";
import { FROZEN_HUB_MOMENT } from "./frozen-hub";
import { SCRIPTED_PLANS_FOLDER } from "./scripted-plans";

test.beforeAll(async () => {
  await buildWidgetPackage();
});

const run = promisify(execFile);
const REPO = join(__dirname, "..");
const HARNESS = "http://agent-hub-widget.test/";
const LIB = `/${WIDGET_FOLDER_NAME}/lib/`;
const ROOMY_SCREEN = { width: 1280, height: 800 };
const NODE_BIN = dirname(process.execPath);

type CommandResult = { output: string; error?: string };
type Camera = { zoom: number; x: number; y: number };
type Sample = Camera & { t: number };
type Box = { x: number; y: number; width: number; height: number };

function environmentFor(databasePath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...extra,
    [HUB_DATABASE_PATH_VARIABLE]: databasePath,
    [HUB_FROZEN_AT_VARIABLE]: FROZEN_HUB_MOMENT,
    [CREW_FILE_VARIABLE]: extra[CREW_FILE_VARIABLE] ?? "",
    [HUB_PLANS_FOLDER_VARIABLE]: SCRIPTED_PLANS_FOLDER,
    [HUB_PROJECTS_FOLDERS_VARIABLE]: SCRIPTED_PLANS_FOLDER,
  };
}

async function widgetRefresh(databasePath: string): Promise<CommandResult> {
  const { stdout } = await run("/bin/sh", ["-c", widgetCommand(REPO, NODE_BIN)], { env: environmentFor(databasePath) });
  return { output: stdout };
}

function fakeClaudeIn(folder: string): Record<string, string> {
  const bin = join(folder, "bin");
  const claudeHome = join(folder, "claude-home");
  mkdirSync(bin, { recursive: true });
  mkdirSync(claudeHome, { recursive: true });
  writeInventedCrew(claudeHome);
  writeFileSync(join(bin, "claude"), `#!${process.execPath}\nimport(${JSON.stringify(join(REPO, "tests", "hub", "fake-claude.mjs"))});\n`);
  chmodSync(join(bin, "claude"), 0o755);
  return { PATH: `${bin}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: claudeHome, HUB_NOTIFIER: "" };
}

const HARNESS_PAGE = `<!doctype html>
<html><head><style>
  html, body { margin: 0; height: 100%; background: linear-gradient(160deg, #8fa3b8 0%, #b7b0c4 55%, #d6c3b5 100%); }
  #widget { position: fixed; right: 24px; bottom: 24px; }
</style></head>
<body><div id="widget"></div>
<script type="module">
  const [float, village] = await Promise.all([import("${LIB}float.js"), import("${LIB}village/index.js")]);
  const host = document.getElementById("widget");
  const door = {
    run: (command) => window.runCommand(command),
    decideCommand: window.decideCommand,
    runCommand: window.runButtonCommand,
    housesCommand: window.housesCommand,
    chatCommand: window.chatCommand,
    restartCommand: window.restartCommand,
    soundsFolder: "",
  };
  window.refresh = (result) => float.showFloatingVillage(host, village, result, door);
  window.refresh({ output: "" });
</script></body></html>`;

const WIDGET_FILES = ["float.js", "ask.js", "run.js", "place.js", "ledger.js", "street.js", "chat.js", "sounds.js", "qr.js", "typing-pulse.js", "make-space.js", "approval-popup.js", "camera.js", "mailbox.js"];

/** The widget on a wallpaper, its village refreshed from an invented record, ready to click. */
async function openWidget(page: Page, testInfo: TestInfo): Promise<void> {
  const record = join(testInfo.outputPath("record"), "hub.sqlite");
  seedFixtureRecord(record);
  const chatEnvironment = fakeClaudeIn(testInfo.outputPath("chat"));
  const chatCommand = widgetChatCommand(REPO, NODE_BIN);
  await page.exposeFunction("runCommand", async (command: string) => {
    if (command.startsWith("/usr/bin/afplay ")) return "";
    const extra = command.startsWith(`${chatCommand} `) ? chatEnvironment : undefined;
    const { stdout } = await run("/bin/sh", ["-c", command], { env: environmentFor(record, extra) });
    return stdout;
  });
  await page.addInitScript((commands) => Object.assign(window, commands), {
    decideCommand: widgetDecideCommand(REPO, NODE_BIN),
    runButtonCommand: widgetRunCommand(REPO, NODE_BIN),
    housesCommand: widgetHousesCommand(REPO, NODE_BIN),
    chatCommand,
    restartCommand: widgetRestartCommand(REPO, NODE_BIN),
  });
  await page.route(`${HARNESS}**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ body: HARNESS_PAGE, contentType: "text/html" });
    if (WIDGET_FILES.some((file) => path === `${LIB}${file}`)) return route.fulfill({ path: join(REPO, "widget", path.slice(LIB.length)), contentType: "text/javascript" });
    if (path.startsWith(`${LIB}village/`)) return route.fulfill({ path: join(WIDGET_PACKAGE_FOLDER, path.slice(`${LIB}village/`.length)), contentType: "text/javascript" });
    return route.fulfill({ status: 404 });
  });
  await page.goto(HARNESS);
  await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "loading");
  const result = await widgetRefresh(record);
  await page.evaluate((shown) => (window as unknown as { refresh(result: unknown): void }).refresh(shown), result);
}

/** A real click on the middle of the village. The small village bobs with motion on, so Playwright's own click never finds it "stable". */
async function clickVillage(page: Page): Promise<void> {
  const box = await page.locator(".agent-hub-lens canvas").boundingBox();
  if (box === null) throw new Error("No village on screen");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Opens the widget and clicks the village into the close look, the camera at the whole picture. */
async function openCloseLook(page: Page, testInfo: TestInfo): Promise<void> {
  await openWidget(page, testInfo);
  await clickVillage(page);
  await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "yes");
  await settled(page);
  await layoutStill(page);
}

/** Waits for the island to finish easing to its new size: the camera's shares are of the window as it ends up. */
async function layoutStill(page: Page): Promise<void> {
  let last = "";
  let still = 0;
  for (let tries = 0; tries < 40 && still < 3; tries += 1) {
    const now = JSON.stringify(await page.locator(".agent-hub-window").boundingBox());
    still = now === last ? still + 1 : 0;
    last = now;
    await page.waitForTimeout(80);
  }
}

const lens = (page: Page) => page.locator(".agent-hub-lens");
const place = (page: Page) => page.locator(".agent-hub-place");
const houseButton = (page: Page, project: string) => page.getByRole("button", { name: `Talk to ${project}'s crew`, exact: true });
const chatFor = (page: Page, project: string) => page.getByRole("dialog", { name: `Chat with the ${project} crew` });

function cameraOf(transform: string): Camera {
  const found = /translate\((-?[\d.]+)%, (-?[\d.]+)%\) scale\(([\d.]+)\)/.exec(transform);
  if (found === null) throw new Error(`The lens has no camera transform: "${transform}"`);
  const [tx, ty, zoom] = found.slice(1).map(Number);
  return { zoom, x: (0.5 - tx / 100) / zoom, y: (0.5 - ty / 100) / zoom };
}

async function cameraNow(page: Page): Promise<Camera> {
  return cameraOf(await lens(page).evaluate((element: HTMLElement) => element.style.transform));
}

/** Waits until the lens holds still for a few frames' worth of time. */
async function settled(page: Page): Promise<Camera> {
  let last = "";
  let still = 0;
  for (let tries = 0; tries < 60 && still < 3; tries += 1) {
    const now = await lens(page).evaluate((element: HTMLElement) => element.style.transform);
    still = now === last ? still + 1 : 0;
    last = now;
    await page.waitForTimeout(80);
  }
  return cameraOf(last);
}

async function windowBox(page: Page): Promise<Box> {
  const box = await page.locator(".agent-hub-window").boundingBox();
  if (box === null) throw new Error("The widget shows no village window");
  return box;
}

const middleOf = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const inside = (point: { x: number; y: number }, box: Box) => point.x > box.x && point.x < box.x + box.width && point.y > box.y && point.y < box.y + box.height;

/** The picture spot (shares of the whole picture) under a window share, for a camera. */
const spotUnder = (camera: Camera, share: { x: number; y: number }) => ({ x: camera.x + (share.x - 0.5) / camera.zoom, y: camera.y + (share.y - 0.5) / camera.zoom });

async function startSampling(page: Page): Promise<void> {
  await page.evaluate(() => {
    const element = document.querySelector(".agent-hub-lens") as HTMLElement;
    const holder = window as unknown as { cameraSamples: { t: number; transform: string }[]; sampling: boolean };
    holder.cameraSamples = [];
    holder.sampling = true;
    const tick = (t: number) => {
      if (!holder.sampling) return;
      holder.cameraSamples.push({ t, transform: element.style.transform });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopSampling(page: Page): Promise<Sample[]> {
  const raw = await page.evaluate(() => {
    const holder = window as unknown as { cameraSamples: { t: number; transform: string }[]; sampling: boolean };
    holder.sampling = false;
    return holder.cameraSamples;
  });
  return raw.map(({ t, transform }) => ({ t, ...cameraOf(transform) }));
}

type Feel = { jumps: string[]; reversals: string[]; overshoots: string[]; stalls: string[] };

/**
 * What a run of frames feels like. A jump: one frame moves the picture by more than
 * `jumpShare` of the window, or zooms by more than 20%. A reversal: the zoom turns back
 * in a run that should only go one way. An overshoot: past 1x..5x, or past `target`.
 * A stall (glides only, where nothing waits on input): the picture freezes for more than 120 ms mid-move.
 */
function feelOf(samples: Sample[], { oneWayZoom = false, target, jumpShare = 0.12, glide = false }: { oneWayZoom?: boolean; target?: Camera; jumpShare?: number; glide?: boolean } = {}): Feel {
  const feel: Feel = { jumps: [], reversals: [], overshoots: [], stalls: [] };
  let direction = 0;
  let lastChange: number | null = null;
  const moving = samples.map((sample, index) => index > 0 && (sample.zoom !== samples[index - 1].zoom || sample.x !== samples[index - 1].x || sample.y !== samples[index - 1].y));
  const lastMove = moving.lastIndexOf(true);
  samples.forEach((sample, index) => {
    if (sample.zoom < 0.999 || sample.zoom > 5.001) feel.overshoots.push(`frame ${index}: zoom ${sample.zoom}`);
    if (target !== undefined && samples[0].zoom !== target.zoom) {
      const goingIn = target.zoom > samples[0].zoom;
      if (goingIn ? sample.zoom > target.zoom * 1.005 : sample.zoom < target.zoom / 1.005) feel.overshoots.push(`frame ${index}: zoom ${sample.zoom.toFixed(3)} past ${target.zoom}`);
    }
    if (index === 0) return;
    const before = samples[index - 1];
    const zoomStep = Math.abs(Math.log(sample.zoom / before.zoom));
    const shift = Math.hypot(sample.x - before.x, sample.y - before.y) * sample.zoom;
    if (zoomStep > Math.log(1.2) || shift > jumpShare) feel.jumps.push(`frame ${index}: zoom ${before.zoom.toFixed(3)}->${sample.zoom.toFixed(3)}, picture moved ${(shift * 100).toFixed(1)}% of the window`);
    if (oneWayZoom && zoomStep > 0.002) {
      const now = Math.sign(sample.zoom - before.zoom);
      if (direction !== 0 && now !== direction) feel.reversals.push(`frame ${index}: zoom turned back at ${sample.zoom.toFixed(3)}`);
      direction = now;
    }
    if (moving[index]) {
      if (glide && lastChange !== null && sample.t - lastChange > 120 && index <= lastMove) feel.stalls.push(`frame ${index}: held ${Math.round(sample.t - lastChange)} ms`);
      lastChange = sample.t;
    }
  });
  return feel;
}

function expectSmooth(feel: Feel): void {
  expect.soft(feel.jumps, "frames where the picture jumps").toEqual([]);
  expect.soft(feel.reversals, "frames where the zoom turns back").toEqual([]);
  expect.soft(feel.overshoots, "frames past the limits or the target").toEqual([]);
  expect.soft(feel.stalls, "frames where a move freezes").toEqual([]);
}

/** A two-finger trackpad scroll as Safari sends it: small pixel wheels while the fingers move, then a momentum tail that shrinks away. */
function trackpadDeltas(direction: { x: number; y: number }, { fingerFrames = 14, peak = 9, decay = 0.93 } = {}): { dx: number; dy: number }[] {
  const deltas: { dx: number; dy: number }[] = [];
  for (let frame = 0; frame < fingerFrames; frame += 1) {
    const size = peak * Math.min(1, (frame + 1) / 4);
    deltas.push({ dx: direction.x * size, dy: direction.y * size });
  }
  for (let size = peak * decay; size >= 0.4; size *= decay) deltas.push({ dx: direction.x * size, dy: direction.y * size });
  return deltas;
}

async function dispatchWheels(page: Page, point: { x: number; y: number }, deltas: { dx: number; dy: number }[], intervalMs = 16): Promise<void> {
  await page.evaluate(
    async ({ point, deltas, intervalMs }) => {
      for (const { dx, dy } of deltas) {
        const target = document.elementFromPoint(point.x, point.y) ?? document.body;
        target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, deltaX: dx, deltaY: dy, deltaMode: 0 }));
        await new Promise((done) => setTimeout(done, intervalMs));
      }
    },
    { point, deltas, intervalMs },
  );
}

/** A trackpad pinch as Safari sends it: gesturestart, gesturechange with a growing `scale`, gestureend. */
async function dispatchPinch(page: Page, point: { x: number; y: number }, scales: number[], { end = true, intervalMs = 16 } = {}): Promise<void> {
  await page.evaluate(
    async ({ point, scales, end, intervalMs }) => {
      const fire = (type: string, scale: number) => {
        const target = document.elementFromPoint(point.x, point.y) ?? document.body;
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { scale, rotation: 0, clientX: point.x, clientY: point.y });
        target.dispatchEvent(event);
      };
      fire("gesturestart", 1);
      for (const scale of scales) {
        fire("gesturechange", scale);
        await new Promise((done) => setTimeout(done, intervalMs));
      }
      if (end) fire("gestureend", scales[scales.length - 1] ?? 1);
    },
    { point, scales, end, intervalMs },
  );
}

/** A pinch as Safari can also send it: gesture events and ctrl wheels for the same fingers, each wheel `deltaY` px. */
async function dispatchPinchWithWheels(page: Page, point: { x: number; y: number }, deltaY: number, events: number): Promise<void> {
  await page.evaluate(
    async ({ point, deltaY, events }) => {
      const target = () => document.elementFromPoint(point.x, point.y) ?? document.body;
      const gesture = (type: string, scale: number) => target().dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, rotation: 0, clientX: point.x, clientY: point.y }));
      gesture("gesturestart", 1);
      for (let event = 1; event <= events; event += 1) {
        target().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, clientX: point.x, clientY: point.y, deltaY, deltaMode: 0 }));
        gesture("gesturechange", 2 ** ((-deltaY * 0.02 * event)));
        await new Promise((done) => setTimeout(done, 16));
      }
      gesture("gestureend", 2 ** (-deltaY * 0.02 * events));
    },
    { point, deltaY, events },
  );
}

const pinchScales = (to: number, steps = 20) => Array.from({ length: steps }, (_, index) => 1 + ((to - 1) * (index + 1)) / steps);

const WHOLE = { zoom: 1, x: 0.5, y: 0.5 };

/** Chromium's wheel steps are whole pixels but not Safari's notch size, so right after a trackpad scroll they'd still count as the trackpad: wait out the quiet. */
async function mouseWheelAfterTrackpad(page: Page): Promise<void> {
  await page.waitForTimeout(450);
}

/** Somewhere in the village window with only the picture under it, no house or button. */
async function emptySpot(page: Page): Promise<{ x: number; y: number; share: { x: number; y: number } }> {
  const box = await windowBox(page);
  const found = await page.evaluate((box) => {
    for (const sy of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
      for (const sx of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
        const at = { x: box.x + box.width * sx, y: box.y + box.height * sy };
        if (document.elementFromPoint(at.x, at.y)?.tagName === "CANVAS") return { ...at, share: { x: sx, y: sy } };
      }
    }
    return null;
  }, box);
  if (found === null) throw new Error("No empty spot of village in the window");
  return found;
}

/** Zooms in with the mouse wheel over `point` and waits for the camera to settle. */
async function wheelIn(page: Page, point: { x: number; y: number }, notches: number): Promise<Camera> {
  await page.mouse.move(point.x, point.y);
  for (let notch = 0; notch < notches; notch += 1) await page.mouse.wheel(0, -100);
  return settled(page);
}

/** The middle of a house's spot on screen, checked to be inside the village window. */
async function houseMiddle(page: Page, project: string): Promise<{ x: number; y: number }> {
  const box = await houseButton(page, project).boundingBox();
  if (box === null) throw new Error(`${project}'s house isn't on screen`);
  return middleOf(box);
}

async function projectsOnStreet(page: Page): Promise<string[]> {
  const labels = await page.locator(".agent-hub-lens button[aria-haspopup='dialog']").evaluateAll((spots) => spots.map((spot) => spot.getAttribute("aria-label") ?? ""));
  return labels.map((label) => /^Talk to (.+)'s crew$/.exec(label)?.[1]).filter((project): project is string => project !== undefined);
}

async function windowScroll(page: Page): Promise<{ left: number; top: number }> {
  return page.locator(".agent-hub-window").evaluate((element) => ({ left: element.scrollLeft, top: element.scrollTop }));
}

test.describe("the free camera's feel", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "no-preference", viewport: ROOMY_SCREEN });

  test("a two-finger trackpad scroll walks the picture 1:1 with its momentum tail, smoothly, and does nothing at the whole picture", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const middle = middleOf(box);
    await dispatchWheels(page, middle, trackpadDeltas({ x: 0.6, y: 0.8 }));
    expect(await settled(page)).toEqual(WHOLE);
    await mouseWheelAfterTrackpad(page);
    const before = await wheelIn(page, middle, 6);
    expect(before.zoom).toBeGreaterThan(1.5);
    const deltas = trackpadDeltas({ x: 0, y: 1 }, { peak: 6 });
    await startSampling(page);
    await dispatchWheels(page, middle, deltas);
    const after = await settled(page);
    expectSmooth(feelOf(await stopSampling(page)));
    expect(after.zoom).toBeCloseTo(before.zoom, 3);
    expect(after.x).toBeCloseTo(before.x, 3);
    // 1:1: the picture went up by as many screen pixels as the fingers scrolled, momentum tail and all.
    const scrolled = deltas.reduce((sum, delta) => sum + delta.dy, 0);
    expect(Math.abs((after.y - before.y) * after.zoom * box.height - scrolled)).toBeLessThan(1.5);
  });

  test("a two-finger scroll past the village's edge gives a little, then eases back to the edge", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const middle = middleOf(await windowBox(page));
    await wheelIn(page, middle, 6);
    await startSampling(page);
    await dispatchWheels(page, middle, trackpadDeltas({ x: 1, y: 0 }, { peak: 40, fingerFrames: 30 }));
    const end = await settled(page);
    const samples = await stopSampling(page);
    expectSmooth(feelOf(samples));
    const edge = 1 - 0.5 / end.zoom;
    expect(end.x).toBeCloseTo(edge, 3);
    const furthestPast = (Math.max(...samples.map((sample) => sample.x)) - edge) * end.zoom;
    expect(furthestPast, "how far past the edge the picture was pulled, as a share of the window").toBeGreaterThan(0.01);
    expect(furthestPast).toBeLessThan(0.08);
  });

  test("a sideways two-finger swipe walks the picture sideways", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const middle = middleOf(box);
    await wheelIn(page, middle, 4);
    const before = await cameraNow(page);
    await dispatchWheels(page, middle, trackpadDeltas({ x: 1, y: 0 }));
    const after = await settled(page);
    expect(after.zoom).toBeCloseTo(before.zoom, 3);
    expect(Math.abs(after.x - before.x), "the camera's x after a sideways swipe").toBeGreaterThan(0.02);
  });

  test("a diagonal two-finger scroll stays smooth and never jumps", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const pointer = { x: box.x + box.width * 0.7, y: box.y + box.height * 0.6 };
    await wheelIn(page, pointer, 6);
    await startSampling(page);
    await dispatchWheels(page, pointer, trackpadDeltas({ x: 0.7, y: -0.7 }));
    await settled(page);
    await dispatchWheels(page, pointer, trackpadDeltas({ x: -0.7, y: 0.7 }));
    await settled(page);
    expectSmooth(feelOf(await stopSampling(page)));
  });

  test("a Safari pinch zooms around the fingers, smoothly, and a second pinch carries on from the first", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const share = { x: 0.65, y: 0.35 };
    const fingers = { x: box.x + box.width * share.x, y: box.y + box.height * share.y };
    const before = await cameraNow(page);
    await startSampling(page);
    await dispatchPinch(page, fingers, pinchScales(2.5));
    const first = await settled(page);
    await dispatchPinch(page, fingers, pinchScales(1.6));
    const second = await settled(page);
    expectSmooth(feelOf(await stopSampling(page), { oneWayZoom: true }));
    expect(first.zoom).toBeCloseTo(2.5, 2);
    expect(second.zoom).toBeCloseTo(4, 2);
    expect(spotUnder(second, share).x).toBeCloseTo(spotUnder(before, share).x, 2);
    expect(spotUnder(second, share).y).toBeCloseTo(spotUnder(before, share).y, 2);
    // Pinching out past the whole picture holds it there.
    await dispatchPinch(page, fingers, pinchScales(0.05));
    expect(await settled(page)).toEqual({ zoom: 1, x: 0.5, y: 0.5 });
  });

  test("mouse wheel steps zoom toward the pointer in eased steps, with the spot under it held still", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const share = { x: 0.2, y: 0.7 };
    const pointer = { x: box.x + box.width * share.x, y: box.y + box.height * share.y };
    const before = await cameraNow(page);
    await startSampling(page);
    // Chromium at a 2x screen sends a notch as 50 px; six notches is a short roll of the wheel.
    await wheelIn(page, pointer, 6);
    const after = await cameraNow(page);
    expectSmooth(feelOf(await stopSampling(page), { oneWayZoom: true }));
    expect(after.zoom).toBeGreaterThan(1.5);
    expect(spotUnder(after, share).x).toBeCloseTo(spotUnder(before, share).x, 2);
    expect(spotUnder(after, share).y).toBeCloseTo(spotUnder(before, share).y, 2);
  });

  test("a drag pans with the pointer, keeps panning outside the window, and ends on release outside it", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const middle = middleOf(box);
    await wheelIn(page, middle, 6);
    const before = await cameraNow(page);
    await startSampling(page);
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(middle.x + 30, middle.y + 10, { steps: 5 });
    // Out past the window's left edge, onto the wallpaper, and let go there.
    await page.mouse.move(box.x - 40, middle.y + 20, { steps: 12 });
    await page.mouse.up();
    const after = await settled(page);
    expectSmooth(feelOf(await stopSampling(page)));
    await expect(page.locator(".agent-hub-window")).toHaveAttribute("data-panning", "no");
    expect(after.x).toBeGreaterThan(before.x);
    // Released: moving the mouse back over the window doesn't pan any more.
    await page.mouse.move(middle.x, middle.y, { steps: 6 });
    const later = await settled(page);
    expect(later).toEqual(after);
    // And the very next press-free activation of a house still opens it: the keyboard's Enter.
    const project = (await projectsOnStreet(page))[0];
    await houseButton(page, project).focus({ timeout: 2000 });
    await page.keyboard.press("Enter");
    await expect(chatFor(page, project)).toBeVisible();
  });

  test("a pan the system cancels doesn't eat the next keyboard press on a house", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const middle = middleOf(box);
    await wheelIn(page, middle, 4);
    // Safari sends pointercancel when the system takes a drag over (a Mission Control swipe, a three-finger drag ending).
    await page.evaluate(({ x, y }) => {
      const frame = document.querySelector(".agent-hub-window") as HTMLElement;
      const fire = (type: string, at: number) => frame.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, button: 0, buttons: 1, isPrimary: true, clientX: x + at, clientY: y }));
      fire("pointerdown", 0);
      fire("pointermove", 10);
      fire("pointermove", 30);
      fire("pointercancel", 30);
    }, middle);
    await settled(page);
    const project = (await projectsOnStreet(page))[0];
    await houseButton(page, project).focus();
    await page.keyboard.press("Enter");
    await expect(chatFor(page, project), "the house's chat after Enter").toBeVisible({ timeout: 3000 });
  });

  test("after a pan, a real click on a house opens that house, even right away", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const middle = middleOf(box);
    await wheelIn(page, middle, 3);
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(middle.x - 25, middle.y - 15, { steps: 5 });
    await page.mouse.up();
    // No waiting: the click lands while the camera is still easing after the drag.
    const projects = await projectsOnStreet(page);
    let opened: string | null = null;
    for (const project of projects) {
      const at = await houseMiddle(page, project);
      if (!inside(at, box)) continue;
      await page.mouse.click(at.x, at.y);
      opened = project;
      break;
    }
    expect(opened, "a house in sight after the pan").not.toBeNull();
    await expect(chatFor(page, opened as string)).toBeVisible();
  });

  test("a house glides the camera in to 3x without jumps or overshoot, then the chat fades in, whole and not blank", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const project = (await projectsOnStreet(page))[0];
    await startSampling(page);
    await page.mouse.click(...Object.values(await houseMiddle(page, project)) as [number, number]);
    const chat = chatFor(page, project);
    await expect(chat).toHaveAttribute("data-arriving", "yes");
    const end = await settled(page);
    const samples = await stopSampling(page);
    expect(end.zoom).toBeCloseTo(3, 2);
    expectSmooth(feelOf(samples, { oneWayZoom: true, target: end, glide: true }));
    await expect(chat).toHaveAttribute("data-arriving", "no");
    await expect(chat).toBeVisible();
    await expect.poll(() => chat.evaluate((element) => Number(getComputedStyle(element).opacity))).toBe(1);
    await expect(chat.locator("h2")).toHaveText(`${project} crew`);
  });

  for (const how of ["wheel", "drag", "pinch"] as const) {
    test(`a ${how} in the middle of a house's glide takes over from where the camera is, not from where it was going`, async ({ page }, testInfo) => {
      await openCloseLook(page, testInfo);
      const project = (await projectsOnStreet(page))[0];
      const at = await houseMiddle(page, project);
      await page.mouse.click(at.x, at.y);
      await page.waitForTimeout(250);
      const midGlide = await cameraNow(page);
      const middle = middleOf(await windowBox(page));
      expect(midGlide.zoom, "the camera is part way through its glide").toBeLessThan(2.2);
      await startSampling(page);
      if (how === "wheel") await dispatchWheels(page, middle, [{ dx: 0, dy: -1 }]);
      if (how === "pinch") await dispatchPinch(page, middle, [1, 1, 1]);
      if (how === "drag") {
        await page.mouse.move(middle.x, middle.y);
        await page.mouse.down();
        await page.mouse.move(middle.x + 6, middle.y, { steps: 2 });
        await page.mouse.up();
      }
      const after = await settled(page);
      const samples = await stopSampling(page);
      const chat = chatFor(page, project);
      await expect(chat).toHaveAttribute("data-arriving", "no");
      expectSmooth(feelOf(samples));
      // The owner's tiny nudge should leave the camera about where it was when they touched it.
      expect(after.zoom, `zoom after a tiny ${how} at ${midGlide.zoom.toFixed(2)}x mid-glide`).toBeLessThan(midGlide.zoom * 1.15);
    });
  }

  test("chat open, zoom and pan, close it: the camera stays; another house glides from there and its chat shows", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const projects = await projectsOnStreet(page);
    expect(projects.length).toBeGreaterThan(1);
    const [first, second] = projects;
    await page.mouse.click(...Object.values(await houseMiddle(page, first)) as [number, number]);
    await expect(chatFor(page, first)).toHaveAttribute("data-arriving", "no");
    await settled(page);
    await layoutStill(page);
    const box = await windowBox(page);
    const middle = middleOf(box);
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.wheel(0, 150);
    await page.mouse.down();
    await page.mouse.move(middle.x + 40, middle.y - 20, { steps: 6 });
    await page.mouse.up();
    const walked = await settled(page);
    await page.keyboard.press("Escape");
    await expect(chatFor(page, first)).toBeHidden();
    await expect(place(page)).toHaveAttribute("data-zoomed", "yes");
    const afterClose = await settled(page);
    expect(Math.abs(afterClose.zoom - walked.zoom)).toBeLessThan(0.01);
    expect(Math.abs(afterClose.x - walked.x)).toBeLessThan(0.01);

    // The second house may be out of sight now: reached by keyboard, as the owner would.
    await startSampling(page);
    await houseButton(page, second).focus();
    await page.keyboard.press("Enter");
    const chat = chatFor(page, second);
    await expect(chat).toBeVisible();
    const end = await settled(page);
    expectSmooth(feelOf(await stopSampling(page), { target: end, glide: true }));
    expect(end.zoom).toBeCloseTo(3, 2);
    await expect(chat).toHaveAttribute("data-arriving", "no");
    await expect(chat.locator("h2")).toHaveText(`${second} crew`);
  });

  test("reopening the house the camera is already on shows its chat without waiting out an empty glide", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const project = (await projectsOnStreet(page))[0];
    await page.mouse.click(...Object.values(await houseMiddle(page, project)) as [number, number]);
    await expect(chatFor(page, project)).toHaveAttribute("data-arriving", "no");
    await settled(page);
    await page.keyboard.press("Escape");
    await expect(chatFor(page, project)).toBeHidden();
    const at = await houseMiddle(page, project);
    const started = Date.now();
    await page.mouse.click(at.x, at.y);
    await expect(chatFor(page, project)).toHaveAttribute("data-arriving", "no");
    expect(Date.now() - started, "ms before the chat starts to show, the camera already there").toBeLessThan(400);
  });

  test("leaving the close look while zoomed, or mid-glide, eases back to the whole picture with no jump", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    await wheelIn(page, { x: box.x + box.width * 0.25, y: box.y + box.height * 0.3 }, 6);
    await startSampling(page);
    await page.keyboard.press("Escape");
    await expect(place(page)).toHaveAttribute("data-zoomed", "no");
    const out = await settled(page);
    expectSmooth(feelOf(await stopSampling(page), { oneWayZoom: true }));
    expect(out).toEqual({ zoom: 1, x: 0.5, y: 0.5 });

    // Again, this time halfway through a house's glide.
    await clickVillage(page);
    await expect(place(page)).toHaveAttribute("data-zoomed", "yes");
    await settled(page);
    await layoutStill(page);
    const project = (await projectsOnStreet(page))[0];
    await page.mouse.click(...Object.values(await houseMiddle(page, project)) as [number, number]);
    await page.waitForTimeout(350);
    await startSampling(page);
    await page.getByRole("button", { name: "Back to the small village" }).click();
    await expect(place(page)).toHaveAttribute("data-zoomed", "no");
    const outAgain = await settled(page);
    expectSmooth(feelOf(await stopSampling(page)));
    expect(outAgain).toEqual({ zoom: 1, x: 0.5, y: 0.5 });
    await expect(chatFor(page, project)).toBeHidden();
  });

  test("a pinch still going when the close look closes doesn't leave the small village zoomed in", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const middle = middleOf(await windowBox(page));
    await dispatchPinch(page, middle, pinchScales(2), { end: false });
    await settled(page);
    await page.keyboard.press("Escape");
    await expect(place(page)).toHaveAttribute("data-zoomed", "no");
    await layoutStill(page);
    const small = middleOf(await windowBox(page));
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y) ?? document.body;
      for (const scale of [2.1, 2.2]) target.dispatchEvent(Object.assign(new Event("gesturechange", { bubbles: true, cancelable: true }), { scale, clientX: x, clientY: y }));
      target.dispatchEvent(Object.assign(new Event("gestureend", { bubbles: true, cancelable: true }), { scale: 2.2, clientX: x, clientY: y }));
    }, small);
    expect(await settled(page)).toEqual({ zoom: 1, x: 0.5, y: 0.5 });
  });

  test("resizing the screen while zoomed keeps the camera on the same spot", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const before = await wheelIn(page, { x: box.x + box.width * 0.7, y: box.y + box.height * 0.3 }, 5);
    for (const size of [{ width: 760, height: 470 }, { width: 1600, height: 1000 }, ROOMY_SCREEN]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(150);
      const now = await settled(page);
      expect(Math.abs(now.zoom - before.zoom)).toBeLessThan(0.001);
      expect(Math.abs(now.x - before.x)).toBeLessThan(0.001);
      expect(await windowScroll(page)).toEqual({ left: 0, top: 0 });
      // The lens still fills its window exactly, before the camera's own scale.
      const sizes = await lens(page).evaluate((element: HTMLElement) => ({ lens: element.offsetWidth, window: (element.parentElement as HTMLElement).offsetWidth }));
      expect(sizes.lens).toBe(sizes.window);
    }
  });

  test("after using the camera, the small village still moves, resizes from its edges, and clicks back into the close look", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const middle = middleOf(box);
    await wheelIn(page, middle, 5);
    await page.mouse.down();
    await page.mouse.move(middle.x + 50, middle.y + 30, { steps: 6 });
    await page.mouse.up();
    await dispatchPinch(page, middle, pinchScales(1.3));
    await settled(page);
    await page.keyboard.press("Escape");
    await expect(place(page)).toHaveAttribute("data-zoomed", "no");
    await settled(page);
    await page.waitForTimeout(700);

    const islandBefore = await place(page).boundingBox();
    if (islandBefore === null) throw new Error("No island");
    // Wheels over the small village leave its camera alone.
    await dispatchWheels(page, middleOf(islandBefore), trackpadDeltas({ x: 0, y: -1 }));
    expect(await settled(page)).toEqual({ zoom: 1, x: 0.5, y: 0.5 });

    const west = page.locator(".agent-hub-edge[data-edge='w']");
    const westBox = await west.boundingBox();
    if (westBox === null) throw new Error("No west edge");
    const grab = middleOf(westBox);
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x - 80, grab.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    const resized = await place(page).boundingBox();
    if (resized === null) throw new Error("No island");
    expect(resized.width, "the island's width after dragging its west edge out").toBeGreaterThan(islandBefore.width + 30);
    expect(await place(page).getAttribute("data-zoomed")).toBe("no");

    const picture = middleOf(await windowBox(page));
    await page.mouse.move(picture.x, picture.y);
    await page.mouse.down();
    await page.mouse.move(picture.x - 120, picture.y - 60, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    const moved = await place(page).boundingBox();
    if (moved === null) throw new Error("No island");
    expect(moved.x).toBeLessThan(resized.x - 80);
    await expect(place(page)).toHaveAttribute("data-zoomed", "no");
    expect(await cameraNow(page)).toEqual({ zoom: 1, x: 0.5, y: 0.5 });

    await clickVillage(page);
    await expect(place(page)).toHaveAttribute("data-zoomed", "yes");
  });

  test("zoomed and panned, the pointer still hits the house drawn under it", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const projects = await projectsOnStreet(page);
    const target = projects[projects.length - 1];
    await wheelIn(page, await houseMiddle(page, target), 4);
    const middle = middleOf(box);
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(middle.x + 20, middle.y + 12, { steps: 4 });
    await page.mouse.up();
    await settled(page);
    let checked = 0;
    for (const project of projects) {
      const at = await houseMiddle(page, project);
      if (!inside(at, box)) continue;
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("aria-label") ?? null, at);
      expect(hit, `what sits under ${project}'s house`).toBe(`Talk to ${project}'s crew`);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
    // The hover name: the canvas maps the pointer through the camera to the picture spot drawn there.
    const at = await houseMiddle(page, target);
    const mapped = await page.locator(".agent-hub-lens canvas").evaluate((canvas, { x, y }) => {
      const drawn = canvas.getBoundingClientRect();
      const frame = (canvas.closest(".agent-hub-window") as HTMLElement).getBoundingClientRect();
      return { drawnWider: drawn.width > frame.width * 1.5, share: { x: (x - drawn.left) / drawn.width, y: (y - drawn.top) / drawn.height } };
    }, at);
    expect(mapped.drawnWider).toBe(true);
    // The window bobs a few pixels with motion on, so it is measured again here.
    const camera = await cameraNow(page);
    const now = await windowBox(page);
    const expected = spotUnder(camera, { x: (at.x - now.x) / now.width, y: (at.y - now.y) / now.height });
    expect(Math.abs(mapped.share.x - expected.x)).toBeLessThan(0.01);
    expect(Math.abs(mapped.share.y - expected.y)).toBeLessThan(0.01);
    await page.mouse.click(at.x, at.y);
    await expect(chatFor(page, target)).toBeVisible();
  });

  test("Tab to a house out of sight while zoomed: the picture isn't shoved by the browser, and the focused house comes into view", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    // Zoomed right in on the top left corner: most houses are out of sight.
    await wheelIn(page, { x: box.x + box.width * 0.12, y: box.y + box.height * 0.2 }, 20);
    const before = await cameraNow(page);
    expect(before.zoom).toBeCloseTo(5, 2);
    const projects = await projectsOnStreet(page);
    const hidden: string[] = [];
    for (const project of projects) if (!inside(await houseMiddle(page, project), box)) hidden.push(project);
    expect(hidden.length, "houses out of sight at 5x").toBeGreaterThan(0);
    await houseButton(page, hidden[0]).evaluate((spot: HTMLElement) => spot.focus());
    await page.waitForTimeout(100);
    const after = await settled(page);
    expect.soft(await windowScroll(page), "the village window's own scroll after focusing a house").toEqual({ left: 0, top: 0 });
    expect.soft(inside(await houseMiddle(page, hidden[0]), await windowBox(page)), "the focused house is in sight").toBe(true);
    // The camera's idea of where it is should still match what is drawn.
    const share = { x: 0.5, y: 0.5 };
    const drawn = await page.locator(".agent-hub-lens canvas").evaluate((canvas) => {
      const picture = canvas.getBoundingClientRect();
      const frame = (canvas.closest(".agent-hub-window") as HTMLElement).getBoundingClientRect();
      return { x: (frame.left + frame.width / 2 - picture.left) / picture.width, y: (frame.top + frame.height / 2 - picture.top) / picture.height };
    });
    expect.soft(drawn.x, "picture spot drawn in the window's middle vs the camera's").toBeCloseTo(spotUnder(after, share).x, 2);
  });

  test("a pinch sent as ctrl wheels zooms around the fingers, and Safari's gesture events alongside don't zoom it twice", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const share = { x: 0.65, y: 0.35 };
    const fingers = { x: box.x + box.width * share.x, y: box.y + box.height * share.y };
    const before = await cameraNow(page);
    await startSampling(page);
    // Ten wheels of -5 px at d3's pinch rate: 2 ** (0.1 * 10) = 2x. Counted twice it would be 4x.
    await dispatchPinchWithWheels(page, fingers, -5, 10);
    const after = await settled(page);
    expectSmooth(feelOf(await stopSampling(page), { oneWayZoom: true }));
    expect(after.zoom).toBeCloseTo(2, 2);
    expect(spotUnder(after, share).x).toBeCloseTo(spotUnder(before, share).x, 2);
    expect(spotUnder(after, share).y).toBeCloseTo(spotUnder(before, share).y, 2);
  });

  test("Safari's mouse wheel notches zoom even straight after a trackpad scroll", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const middle = middleOf(await windowBox(page));
    await dispatchWheels(page, middle, trackpadDeltas({ x: 0, y: 1 }, { fingerFrames: 4 }));
    await dispatchWheels(page, middle, [{ dx: 0, dy: -4.000244140625 * 12 }, { dx: 0, dy: -4.000244140625 * 12 }]);
    expect((await settled(page)).zoom).toBeGreaterThan(1.15);
  });

  test("a drag let go while moving coasts on the same way and slows to a stop; let go at rest it stays; a press catches a coast", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const middle = middleOf(await windowBox(page));
    await wheelIn(page, middle, 8);
    const drag = async (by: number, restMs: number) => {
      await page.mouse.move(middle.x, middle.y);
      await page.mouse.down();
      await page.mouse.move(middle.x + by, middle.y, { steps: 6 });
      if (restMs > 0) await page.waitForTimeout(restMs);
      await page.mouse.up();
    };
    // At rest before letting go: no coast.
    await drag(-60, 200);
    const restedRelease = await cameraNow(page);
    expect(Math.abs((await settled(page)).x - restedRelease.x)).toBeLessThan(0.002);

    // Let go while moving left: the picture carries on left, so the camera carries on right.
    await startSampling(page);
    await drag(-60, 0);
    const released = await cameraNow(page);
    const coasted = await settled(page);
    expectSmooth(feelOf(await stopSampling(page)));
    expect(coasted.x - released.x).toBeGreaterThan(0.01);

    // A press while it coasts stops it there.
    await drag(80, 0);
    await page.mouse.down();
    const caught = await cameraNow(page);
    await page.waitForTimeout(300);
    expect(Math.abs((await cameraNow(page)).x - caught.x)).toBeLessThan(0.003);
    await page.mouse.up();
  });

  test("a double-click on the village steps in toward the pointer; with shift it steps back out", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const spot = await emptySpot(page);
    const before = await cameraNow(page);
    await startSampling(page);
    await page.mouse.dblclick(spot.x, spot.y);
    const after = await settled(page);
    expectSmooth(feelOf(await stopSampling(page), { oneWayZoom: true }));
    expect(after.zoom).toBeCloseTo(2, 2);
    expect(spotUnder(after, spot.share).x).toBeCloseTo(spotUnder(before, spot.share).x, 2);
    expect(spotUnder(after, spot.share).y).toBeCloseTo(spotUnder(before, spot.share).y, 2);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.down("Shift");
    await page.mouse.dblclick(spot.x, spot.y);
    await page.keyboard.up("Shift");
    expect(await settled(page)).toEqual(WHOLE);
  });

  test("the keyboard moves the camera in the close look: + and - step at the middle, arrows walk, 0 is the whole village; the chat's text box keeps its keys", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    await page.keyboard.press("+");
    const inOnce = await settled(page);
    // Close, not equal: the lens sits on whole device pixels.
    expect(inOnce.zoom).toBeCloseTo(2, 3);
    expect(inOnce.x).toBeCloseTo(0.5, 3);
    expect(inOnce.y).toBeCloseTo(0.5, 3);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowUp");
    const walked = await settled(page);
    expect(walked.zoom).toBeCloseTo(2, 3);
    expect(walked.x).toBeGreaterThan(0.55);
    expect(walked.y).toBeLessThan(0.45);
    await page.keyboard.press("-");
    expect(await settled(page)).toEqual(WHOLE);
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    expect((await settled(page)).zoom).toBeCloseTo(4, 2);
    await page.keyboard.press("0");
    expect(await settled(page)).toEqual(WHOLE);

    const project = (await projectsOnStreet(page))[0];
    await page.mouse.click(...(Object.values(await houseMiddle(page, project)) as [number, number]));
    const chat = chatFor(page, project);
    await expect(chat).toHaveAttribute("data-arriving", "no");
    const atHouse = await settled(page);
    const field = chat.getByRole("textbox");
    await expect(field).toBeFocused();
    await page.keyboard.type("+-0");
    await page.keyboard.press("ArrowLeft");
    await expect(field).toHaveValue("+-0");
    expect(await settled(page)).toEqual(atHouse);
  });

  test("a glide from one house to a far one while zoomed in dips out a little on the way, and lands at 3x", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const projects = await projectsOnStreet(page);
    const spots = await Promise.all(projects.map(async (project) => ({ project, at: await houseMiddle(page, project) })));
    let [from, to] = [spots[0], spots[1]];
    for (const a of spots) for (const b of spots) if (Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) > Math.hypot(from.at.x - to.at.x, from.at.y - to.at.y)) [from, to] = [a, b];
    await page.mouse.click(from.at.x, from.at.y);
    await expect(chatFor(page, from.project)).toHaveAttribute("data-arriving", "no");
    await settled(page);
    await page.keyboard.press("Escape");
    await expect(chatFor(page, from.project)).toBeHidden();
    await settled(page);
    await layoutStill(page);
    await startSampling(page);
    // Out of sight at 3x: opened the way a click lands, with no focus to bring it into view first.
    await houseButton(page, to.project).evaluate((spot: HTMLElement) => spot.click());
    const end = await settled(page);
    const samples = await stopSampling(page);
    expect(end.zoom).toBeCloseTo(3, 2);
    expectSmooth(feelOf(samples, { glide: true }));
    const lowest = Math.min(...samples.map((sample) => sample.zoom));
    expect(lowest, "the furthest out the glide went").toBeLessThan(2.9);
    expect(lowest).toBeGreaterThan(1.2);
    await expect(chatFor(page, to.project)).toHaveAttribute("data-arriving", "no");
  });

  test("as a house's chat docks, the island and the camera move as one: the house heads straight for where it ends up", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const project = (await projectsOnStreet(page))[0];
    await page.evaluate((name) => {
      const spot = document.querySelector(`[aria-label="Talk to ${name}'s crew"]`) as HTMLElement;
      const holder = window as unknown as { houseSamples: { x: number; y: number }[]; sampling: boolean };
      holder.houseSamples = [];
      holder.sampling = true;
      const tick = () => {
        if (!holder.sampling) return;
        const box = spot.getBoundingClientRect();
        holder.houseSamples.push({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, project);
    await page.mouse.click(...(Object.values(await houseMiddle(page, project)) as [number, number]));
    await expect(chatFor(page, project)).toHaveAttribute("data-arriving", "no");
    await settled(page);
    await layoutStill(page);
    const path = await page.evaluate(() => {
      const holder = window as unknown as { houseSamples: { x: number; y: number }[]; sampling: boolean };
      holder.sampling = false;
      return holder.houseSamples;
    });
    const last = path[path.length - 1];
    const away = path.map((point) => Math.hypot(point.x - last.x, point.y - last.y));
    const drifts = away.flatMap((distance, index) => (index > 0 && distance > away[index - 1] + 2 ? [`frame ${index}: ${away[index - 1].toFixed(1)} -> ${distance.toFixed(1)} px from the end`] : []));
    expect(drifts, "frames where the house heads away from where it ends up").toEqual([]);
  });

  test("a glide still ends, and its chat still shows, when frames stop coming (the widget hidden)", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const project = (await projectsOnStreet(page))[0];
    const at = await houseMiddle(page, project);
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
    });
    await page.mouse.click(at.x, at.y);
    await expect(chatFor(page, project)).toHaveAttribute("data-arriving", "no", { timeout: 2000 });
    expect((await cameraNow(page)).zoom).toBeCloseTo(3, 2);
  });

  test("after a plain click or a drag on the village itself, + still zooms the camera", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const spot = await emptySpot(page);
    await page.mouse.click(spot.x, spot.y);
    await page.keyboard.press("+");
    expect.soft((await settled(page)).zoom, "zoom after + right after a plain click on the village").toBeCloseTo(2, 2);
    const middle = middleOf(await windowBox(page));
    await page.keyboard.press("0");
    await settled(page);
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.wheel(0, -100);
    const before = await settled(page);
    await page.mouse.down();
    await page.mouse.move(middle.x + 40, middle.y, { steps: 5 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    await settled(page);
    await page.keyboard.press("+");
    expect.soft((await settled(page)).zoom, "zoom after + right after a drag").toBeCloseTo(before.zoom * 2, 1);
  });

  test("scrolling back from a pulled edge brings the picture back straight away, no dead stretch to unwind", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    await wheelIn(page, { x: box.x + box.width * 0.9, y: box.y + box.height * 0.5 }, 6);
    await mouseWheelAfterTrackpad(page);
    const middle = middleOf(box);
    // The fingers push well past the right edge, then come back 150 px without lifting.
    await dispatchWheels(page, middle, Array.from({ length: 30 }, () => ({ dx: 30, dy: 0 })));
    const pulled = await cameraNow(page);
    const edge = 1 - 0.5 / pulled.zoom;
    const pulledPx = (pulled.x - edge) * pulled.zoom * box.width;
    expect(pulledPx, "px the picture shows past the edge").toBeGreaterThan(20);
    await dispatchWheels(page, middle, Array.from({ length: 10 }, () => ({ dx: -15, dy: 0 })));
    await page.waitForTimeout(50);
    const back = await cameraNow(page);
    const backPx = (back.x - edge) * back.zoom * box.width;
    // 150 px back is more than the whole stretch shown: at least half of it should be gone.
    expect(backPx, `px still past the edge after scrolling 150 px back (was ${pulledPx.toFixed(1)})`).toBeLessThan(pulledPx / 2);
  });

  test("a pinch whose gesture event lands before its ctrl wheel still zooms once", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    const fingers = middleOf(box);
    await page.evaluate(async (point) => {
      const target = () => document.elementFromPoint(point.x, point.y) ?? document.body;
      const gesture = (type: string, scale: number) => target().dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, rotation: 0, clientX: point.x, clientY: point.y }));
      gesture("gesturestart", 1);
      for (let event = 1; event <= 10; event += 1) {
        gesture("gesturechange", 2 ** (0.1 * event));
        target().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, clientX: point.x, clientY: point.y, deltaY: -5, deltaMode: 0 }));
        await new Promise((done) => setTimeout(done, 16));
      }
      gesture("gestureend", 2);
    }, fingers);
    // Ten wheels of -5 px are 2x; any gesture zoom on top is the pinch counted twice.
    expect((await settled(page)).zoom).toBeCloseTo(2, 1);
  });

  test("focus landing on a far house mid-glide (Tab, VoiceOver) still lets the opening chat show", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const projects = await projectsOnStreet(page);
    const spots = await Promise.all(projects.map(async (project) => ({ project, at: await houseMiddle(page, project) })));
    const from = spots[0];
    const far = spots.reduce((best, spot) => (Math.hypot(spot.at.x - from.at.x, spot.at.y - from.at.y) > Math.hypot(best.at.x - from.at.x, best.at.y - from.at.y) ? spot : best));
    expect(far.project).not.toBe(from.project);
    await page.mouse.click(from.at.x, from.at.y);
    const chat = chatFor(page, from.project);
    await expect(chat).toHaveAttribute("data-arriving", "yes");
    await page.waitForTimeout(120);
    await houseButton(page, far.project).evaluate((spot: HTMLElement) => spot.focus());
    await settled(page);
    await expect(chat, "the chat still waiting unseen after the camera stopped").toHaveAttribute("data-arriving", "no", { timeout: 2000 });
  });

  test("a realistic mix: a trackpad tail, one Safari notch at a time, then small trackpad deltas again", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const middle = middleOf(await windowBox(page));
    await dispatchWheels(page, middle, trackpadDeltas({ x: 0, y: 1 }, { fingerFrames: 3 }));
    // Slow single notches, 120 ms apart, during the quiet window.
    await dispatchWheels(page, middle, [{ dx: 0, dy: -4.000244140625 }, { dx: 0, dy: -4.000244140625 }, { dx: 0, dy: -4.000244140625 * 3 }], 120);
    const zoomed = await settled(page);
    expect(zoomed.zoom, "three Safari notches zoom in").toBeGreaterThan(1.01);
    // Straight back to the trackpad with small deltas: a pan, not a zoom.
    await dispatchWheels(page, middle, trackpadDeltas({ x: 0.5, y: -0.5 }, { peak: 3 }));
    const panned = await settled(page);
    expect(panned.zoom).toBeCloseTo(zoomed.zoom, 3);
  });

  test("pressing the picture takes focus without a ring or a Tab stop, and wheels or pinches leave the chat field's focus alone", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const spot = await emptySpot(page);
    await page.keyboard.press("Tab");
    await page.mouse.click(spot.x, spot.y);
    const frame = page.locator(".agent-hub-window");
    await expect(frame).toBeFocused();
    const ring = await frame.evaluate((element) => ({ visible: element.matches(":focus-visible"), outline: getComputedStyle(element).outlineStyle, shadow: getComputedStyle(element).boxShadow }));
    expect.soft(ring.outline === "none" || !ring.visible, `focus ring on the village window: ${JSON.stringify(ring)}`).toBe(true);
    // Tab from the window walks on into the houses; the window itself is never a Tab stop.
    const stops: string[] = [];
    await page.locator(".agent-hub-restart").focus();
    for (let press = 0; press < 30; press += 1) {
      await page.keyboard.press("Tab");
      stops.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.className ?? ""));
    }
    expect.soft(stops.filter((name) => name.includes("agent-hub-window")), "Tab stops on the village window").toEqual([]);

    const project = (await projectsOnStreet(page))[0];
    await settled(page);
    await page.mouse.click(...(Object.values(await houseMiddle(page, project)) as [number, number]));
    const chat = chatFor(page, project);
    await expect(chat).toHaveAttribute("data-arriving", "no");
    const field = chat.getByRole("textbox");
    await expect(field).toBeFocused();
    const middle = middleOf(await windowBox(page));
    await dispatchWheels(page, middle, trackpadDeltas({ x: 0.5, y: 0.5 }, { fingerFrames: 4 }));
    await dispatchPinchWithWheels(page, middle, -3, 4);
    await settled(page);
    await expect.soft(field, "the chat field after a scroll and a pinch over the village").toBeFocused();
  });

  test("a chain of three house clicks, each mid-glide, ends on the last house with its chat shown, and not before the camera lands", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const projects = await projectsOnStreet(page);
    expect(projects.length).toBeGreaterThan(2);
    const [a, b, c] = [projects[0], projects[projects.length - 1], projects[Math.floor(projects.length / 2)]];
    await page.evaluate(() => {
      const holder = window as unknown as { log: { t: number; transform: string; arriving: string | null }[]; sampling: boolean };
      holder.log = [];
      holder.sampling = true;
      const tick = (t: number) => {
        if (!holder.sampling) return;
        const chat = document.querySelector(".agent-hub-chat") as HTMLElement | null;
        holder.log.push({ t, transform: (document.querySelector(".agent-hub-lens") as HTMLElement).style.transform, arriving: chat?.hidden ? "hidden" : (chat?.dataset.arriving ?? null) });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    for (const project of [a, b, c]) {
      await houseButton(page, project).evaluate((spot: HTMLElement) => spot.click());
      await page.waitForTimeout(150);
    }
    const chat = chatFor(page, c);
    await expect(chat).toHaveAttribute("data-arriving", "no", { timeout: 3000 });
    await expect(chat.locator("h2")).toHaveText(`${c} crew`);
    const end = await settled(page);
    const log = await page.evaluate(() => {
      const holder = window as unknown as { log: { t: number; transform: string; arriving: string | null }[]; sampling: boolean };
      holder.sampling = false;
      return holder.log;
    });
    expect(end.zoom).toBeCloseTo(3, 2);
    const shownAt = log.findIndex((entry) => entry.arriving === "no");
    const camAt = cameraOf(log[shownAt].transform);
    expect.soft(Math.hypot(camAt.x - end.x, camAt.y - end.y) * end.zoom, `how far (window shares) the camera still had to go when the chat began to show (frame ${shownAt} of ${log.length})`).toBeLessThan(0.02);
    expect.soft(Math.abs(Math.log(camAt.zoom / end.zoom)), "zoom still to go when the chat began to show").toBeLessThan(0.02);
    // The chat showed once, and stayed: no flicker back to waiting.
    const flips = log.slice(shownAt).filter((entry) => entry.arriving === "yes");
    expect.soft(flips.length, "frames the chat went back to unseen after showing").toBe(0);
  });

  test("a two-finger scroll into a corner stretches both ways, at most 8%, springs back to the corner, and comes back 1:1 on both axes", async ({ page }, testInfo) => {
    await openCloseLook(page, testInfo);
    const box = await windowBox(page);
    await wheelIn(page, { x: box.x + box.width * 0.9, y: box.y + box.height * 0.9 }, 6);
    await mouseWheelAfterTrackpad(page);
    const middle = middleOf(box);
    await startSampling(page);
    await dispatchWheels(page, middle, Array.from({ length: 40 }, () => ({ dx: 30, dy: 30 })));
    const pulled = await cameraNow(page);
    const edge = { x: 1 - 0.5 / pulled.zoom, y: 1 - 0.5 / pulled.zoom };
    const past = (camera: Camera) => ({ x: (camera.x - edge.x) * camera.zoom, y: (camera.y - edge.y) * camera.zoom });
    expect(past(pulled).x, "x past its edge").toBeGreaterThan(0.01);
    expect(past(pulled).y, "y past its edge").toBeGreaterThan(0.01);
    // Back up and left 40 px, still pulled: the picture follows 1:1 on both axes.
    await dispatchWheels(page, middle, Array.from({ length: 4 }, () => ({ dx: -10, dy: -10 })));
    // Read before the 120 ms rest springs it; the camera trails the fingers by its short follow ease.
    await page.waitForTimeout(90);
    const back = await cameraNow(page);
    expect.soft((past(pulled).x - past(back).x) * box.width, "px x came back for 40 px of fingers").toBeGreaterThan(Math.min(25, past(pulled).x * box.width - 1));
    expect.soft((past(pulled).y - past(back).y) * box.height, "px y came back for 40 px of fingers").toBeGreaterThan(Math.min(25, past(pulled).y * box.height - 1));
    const end = await settled(page);
    const samples = await stopSampling(page);
    expectSmooth(feelOf(samples));
    const most = samples.reduce((top, sample) => ({ x: Math.max(top.x, past(sample).x), y: Math.max(top.y, past(sample).y) }), { x: 0, y: 0 });
    expect.soft(most.x, "furthest x stretch").toBeLessThanOrEqual(0.0801);
    expect.soft(most.y, "furthest y stretch").toBeLessThanOrEqual(0.0801);
    // Springs back to the edge, never past it; an axis the fingers already brought back inside stays where they left it.
    for (const axis of ["x", "y"] as const) {
      const size = axis === "x" ? box.width : box.height;
      const endPx = (end[axis] - edge[axis]) * end.zoom * size;
      const backPx = past(back)[axis] * size;
      expect.soft(endPx, `px past the ${axis} edge after the spring`).toBeLessThan(0.5);
      // `back` is read mid-follow (before the 120 ms rest springs the other axis), so an axis already inside still
      // trails a few px further in after the read; the edge case (outside) has no trail and keeps the tight 2 px.
      const slack = backPx < 0 ? 4 : 2;
      expect.soft(Math.abs(endPx - Math.min(0, backPx)), `px between where ${axis} rests and the edge (or where the fingers left it inside)`).toBeLessThan(slack);
    }

    // One axis pulled, the other walks freely: right past the edge while scrolling up.
    await dispatchWheels(page, middle, Array.from({ length: 20 }, () => ({ dx: 20, dy: -10 })));
    const sideways = await cameraNow(page);
    expect.soft(past(sideways).x, "x held within the band").toBeLessThanOrEqual(0.0801);
    expect.soft((end.y - sideways.y) * sideways.zoom * box.height, "px y walked for 200 px of fingers").toBeGreaterThan(150);
  });

  for (const order of ["wheel first", "gesture first", "gestures two events ahead"] as const) {
    test(`two pinches in a row, ${order}, each zoom 2x once, with no zoom turning back`, async ({ page }, testInfo) => {
      await openCloseLook(page, testInfo);
      const box = await windowBox(page);
      const share = { x: 0.4, y: 0.6 };
      const fingers = { x: box.x + box.width * share.x, y: box.y + box.height * share.y };
      const before = await cameraNow(page);
      await startSampling(page);
      for (let pinch = 0; pinch < 2; pinch += 1) {
        await page.evaluate(
          async ({ point, order }) => {
            const target = () => document.elementFromPoint(point.x, point.y) ?? document.body;
            const gesture = (type: string, scale: number) => target().dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, rotation: 0, clientX: point.x, clientY: point.y }));
            const wheel = () => target().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, clientX: point.x, clientY: point.y, deltaY: -5, deltaMode: 0 }));
            const lead = order === "gestures two events ahead" ? 2 : 0;
            gesture("gesturestart", 1);
            for (let event = 1; event <= 10 + lead; event += 1) {
              if (order === "wheel first") wheel();
              if (event <= 10) gesture("gesturechange", 2 ** (0.1 * event));
              if (order === "gesture first") wheel();
              if (lead > 0 && event > lead) wheel();
              await new Promise((done) => setTimeout(done, 16));
            }
            gesture("gestureend", 2);
          },
          { point: fingers, order },
        );
        await settled(page);
      }
      const after = await settled(page);
      expectSmooth(feelOf(await stopSampling(page), { oneWayZoom: true }));
      expect(after.zoom).toBeCloseTo(4, 1);
      expect(spotUnder(after, share).x).toBeCloseTo(spotUnder(before, share).x, 2);
      expect(spotUnder(after, share).y).toBeCloseTo(spotUnder(before, share).y, 2);
    });
  }
});
