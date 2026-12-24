import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { execFile, execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { HUB_DATABASE_PATH_VARIABLE, HUB_FROZEN_AT_VARIABLE, HUB_PROJECT_COMMANDS_VARIABLE } from "../lib/hub";
import { houseAgentOf } from "../lib/village/asks";
import { SCREEN_HEIGHT, SCREEN_WIDTH, palette } from "../lib/village/engine";
import { SYSTEM_AGENT } from "../lib/feed/format";
import { noDoorWordsFor } from "../lib/village/asks/words";
import { seedFixtureRecord } from "./fixture-village";
import { CREW_FEED_NAME } from "../lib/feed/translators/build-board-crew";
import { openHubStore } from "../lib/store";
import { WIDGET_PACKAGE_FOLDER, buildWidgetPackage } from "../scripts/widget-build/package";
import { CREW_FILE_VARIABLE, houses, type WakeableHouseEntry } from "../config/houses";
import { carryingLauncher, runStatus, startRun } from "../scripts/hub/run-house";
import { runCommandFor } from "../widget/run.js";
import { WIDGET_FOLDER_NAME, widgetChatCommand, widgetCommand, widgetDecideCommand, widgetHousesCommand, widgetRestartCommand, widgetRunCommand } from "../widget/install";
import { DENIED_WORDS, STOPPED_WORDS, chatsFolderOf } from "../scripts/hub/talk-to-house";
import { qrModulesOf } from "../widget/qr.js";
import { OWNER_SAID_NO_WORDS } from "../mcp/permission-tool";
import { HUB_PROJECTS_FOLDERS_VARIABLE, liveStreet, streetFileOf } from "../lib/hub/street-file";
import { writeInventedCrew } from "../tests/hub/crew-fixture";
import { villageHouses } from "../lib/village/houses";
import { HUB_PLANS_FOLDER_VARIABLE } from "../lib/village/clipboard";
import { FROZEN_HUB_MOMENT } from "./frozen-hub";
import { SCRIPTED_PLANS_FOLDER } from "./scripted-plans";
import { RULE_CODE, wordsOnScreen } from "./plain-words";
import { requestShow, showRequestFileOf } from "../lib/hub/show-request";

const PIXEL_SCALE = 2;

test.beforeAll(async () => {
  await buildWidgetPackage();
});

const run = promisify(execFile);
const REPO = join(__dirname, "..");
// A made-up address the test answers itself. The harness asks for the widget's
// files by the same paths the installed widget uses on Übersicht's own server.
const HARNESS = "http://agent-hub-widget.test/";
const LIB = `/${WIDGET_FOLDER_NAME}/lib/`;
const PREVIEW = join(REPO, "docs", "screenshots", "widget-preview.png");
const NO_NEWS_LABEL = "There is no news from any house.";

type CommandResult = { output: string; error?: string };

function environmentFor(databasePath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    ...extra,
    [HUB_DATABASE_PATH_VARIABLE]: databasePath,
    [HUB_FROZEN_AT_VARIABLE]: FROZEN_HUB_MOMENT,
    // Never the owner's own crew file: its runs would make a house real and land in the pictures. A test may hand its own.
    [CREW_FILE_VARIABLE]: extra[CREW_FILE_VARIABLE] ?? "",
    // Nor the owner's own plans: the whiteboards read the invented ones.
    [HUB_PLANS_FOLDER_VARIABLE]: SCRIPTED_PLANS_FOLDER,
    // Nor the owner's own projects: the "+" offers the invented project folders.
    [HUB_PROJECTS_FOLDERS_VARIABLE]: SCRIPTED_PLANS_FOLDER,
    // Nor the asks of the owner's real projects: their commands print real business records.
    [HUB_PROJECT_COMMANDS_VARIABLE]: "off",
  };
  return environment;
}

/** Runs the installed widget's exact command against a record of the test's own. */
async function widgetRefresh(databasePath: string): Promise<CommandResult> {
  try {
    const { stdout } = await run("/bin/sh", ["-c", widgetCommand(REPO, dirname(process.execPath))], {
      env: environmentFor(databasePath),
    });
    return { output: stdout };
  } catch (failure) {
    const { stdout = "", stderr = "" } = failure as { stdout?: string; stderr?: string };
    return { output: stdout, error: stderr || "the command failed" };
  }
}

function harnessPage(wallpaper: boolean): string {
  const background = wallpaper ? "linear-gradient(160deg, #8fa3b8 0%, #b7b0c4 55%, #d6c3b5 100%)" : "transparent";
  return `<!doctype html>
<html><head><style>
  html, body { margin: 0; height: 100%; background: ${background}; }
  #widget { position: fixed; right: 24px; bottom: 24px; }
</style></head>
<body><div id="widget"></div>
<script type="module">
  const [float, village] = await Promise.all([import("${LIB}float.js"), import("${LIB}village/index.js")]);
  const host = document.getElementById("widget");
  // Übersicht's own run(), played by the test: the command goes to a real shell against the test's record.
  const door = {
    run: (command) => window.runCommand(command),
    decideCommand: window.decideCommand,
    runCommand: window.runButtonCommand,
    housesCommand: window.housesCommand,
    chatCommand: window.chatCommand,
    restartCommand: window.restartCommand,
    soundsFolder: window.soundsFolder,
  };
  window.refresh = (result) => float.showFloatingVillage(host, village, result, door);
  window.refresh({ output: "" });
</script></body></html>`;
}

/** Like Übersicht's run(): resolves with what the command printed, and fails when it fails. */
async function runAgainst(databasePath: string, command: string, extra?: Record<string, string>): Promise<string> {
  const { stdout } = await run("/bin/sh", ["-c", command], { env: environmentFor(databasePath, extra) });
  return stdout;
}

type HarnessOptions = {
  wallpaper: boolean;
  record?: string;
  onRun?: (command: string) => string;
  /** Plays the decide command's part instead of the real one: what it prints. */
  onDecide?: (command: string) => Promise<string>;
  /** Settings only the chat box's commands get: the fake claude first on PATH, and Claude Code's folder in the test's place. */
  chatEnvironment?: Record<string, string>;
  /** Plays the full view's part, which would open a terminal: what it prints. */
  onFullView?: (command: string) => string;
  /** Plays the restart button's reinstall, which would rebuild the real widget. */
  onRestart?: () => string;
  /** Hears each afplay command the chat runs; without it they are dropped. A test never plays a real sound. */
  onSound?: (command: string) => void;
};

/** Where the harness says the widget's WAV files are; the fake runner only checks the names. */
const HARNESS_SOUNDS = join(REPO, "widget", "sounds");

async function openHarness(page: Page, { wallpaper, record, onRun, onDecide, chatEnvironment, onFullView, onRestart, onSound }: HarnessOptions): Promise<void> {
  const restartCommand = widgetRestartCommand(REPO, dirname(process.execPath));
  const chatCommand = widgetChatCommand(REPO, dirname(process.execPath));
  const runButtonCommand = widgetRunCommand(REPO, dirname(process.execPath));
  const decideCommand = widgetDecideCommand(REPO, dirname(process.execPath));
  await page.exposeFunction("runCommand", (command: string) => {
    if (command.startsWith("/usr/bin/afplay ")) {
      onSound?.(command);
      return "";
    }
    if (command === restartCommand) {
      if (onRestart === undefined) throw new Error("This test presses no restart button.");
      return onRestart();
    }
    if (record === undefined) throw new Error("This test runs no commands from the widget.");
    if (onDecide !== undefined && command.startsWith(`${decideCommand} `)) return onDecide(command);
    if (command.startsWith(`${runButtonCommand} `)) {
      if (onRun === undefined) throw new Error("This test presses no run button.");
      return onRun(command);
    }
    if (command.startsWith(`${chatCommand} `)) {
      if (chatEnvironment === undefined) throw new Error("This test talks to no house.");
      if (command.startsWith(`${chatCommand} open `)) {
        if (onFullView === undefined) throw new Error("This test opens no full view.");
        return onFullView(command);
      }
      return runAgainst(record, command, chatEnvironment);
    }
    return runAgainst(record, command);
  });
  await page.addInitScript(
    (commands) => Object.assign(window, commands),
    { decideCommand, runButtonCommand, housesCommand: widgetHousesCommand(REPO, dirname(process.execPath)), chatCommand, restartCommand, soundsFolder: HARNESS_SOUNDS },
  );
  await page.route(`${HARNESS}**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ body: harnessPage(wallpaper), contentType: "text/html" });
    if ([`${LIB}float.js`, `${LIB}ask.js`, `${LIB}run.js`, `${LIB}place.js`, `${LIB}ledger.js`, `${LIB}street.js`, `${LIB}chat.js`, `${LIB}sounds.js`, `${LIB}qr.js`, `${LIB}typing-pulse.js`, `${LIB}make-space.js`, `${LIB}approval-popup.js`, `${LIB}camera.js`, `${LIB}mailbox.js`].includes(path)) {
      return route.fulfill({ path: join(REPO, "widget", path.slice(LIB.length)), contentType: "text/javascript" });
    }
    if (path.startsWith(`${LIB}village/`)) {
      return route.fulfill({ path: join(WIDGET_PACKAGE_FOLDER, path.slice(`${LIB}village/`.length)), contentType: "text/javascript" });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(HARNESS);
  await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "loading");
}

async function showRefresh(page: Page, result: CommandResult): Promise<void> {
  await page.evaluate((shown) => (window as unknown as { refresh(result: unknown): void }).refresh(shown), result);
}

function village(page: Page) {
  return page.locator(".agent-hub-lens canvas");
}

/** The colour of one village pixel of the widget's canvas, as #rrggbb. */
function widgetColourAt(page: Page, x: number, y: number): Promise<string> {
  return village(page).evaluate(
    (canvas: HTMLCanvasElement, { x, y, scale }) => {
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not read the canvas");
      const [red, green, blue] = context.getImageData(x * scale, y * scale, 1, 1).data;
      return "#" + [red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("");
    },
    { x, y, scale: PIXEL_SCALE },
  );
}

/** Whether the whole village picture sits inside the stage that clips it, and the stage wholly on a window of `size`. */
/** A screen with room for the island and its chat side by side. */
const ROOMY_SCREEN = { width: 1280, height: 800 };

/** Whether the open chat sits wholly on screen, beside the island, the island's full height, without covering any of it. */
async function chatSitsBesideIsland(page: Page): Promise<boolean> {
  const panel = await page.locator(".agent-hub-chat:not(.agent-hub-hall)").boundingBox();
  const island = await page.locator(".agent-hub-island").boundingBox();
  const screen = page.viewportSize();
  if (!panel || !island || !screen) return false;
  const apart = panel.x >= island.x + island.width || panel.x + panel.width <= island.x;
  const onScreen = panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= screen.width && panel.y + panel.height <= screen.height;
  return apart && onScreen && Math.abs(panel.height - island.height) <= 1 && Math.abs(panel.y - island.y) <= 1;
}

async function wholeVillageFits(page: Page, size: { width: number; height: number }): Promise<boolean> {
  // The window the camera looks through: with the camera in, the picture inside it is bigger on purpose.
  const picture = await page.locator(".agent-hub-window").boundingBox();
  const stage = await page.locator(".agent-hub-stage").boundingBox();
  if (!picture || !stage) return false;
  const within = (inner: typeof picture, outer: { x: number; y: number; width: number; height: number }) =>
    inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
  return within(picture, stage) && within(stage, { x: 0, y: 0, ...size });
}

/** How many different colours the village canvas holds, and whether its middle is solid. */
async function canvasLook(page: Page): Promise<{ colours: number; middleAlpha: number }> {
  return village(page).evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not read the canvas");
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const colours = new Set<number>();
    for (let index = 0; index < pixels.length; index += 4) {
      colours.add((pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2]);
    }
    const middle = ((canvas.height >> 1) * canvas.width + (canvas.width >> 1)) * 4;
    return { colours: colours.size, middleAlpha: pixels[middle + 3] };
  });
}

/** A record of the test's own, holding only the invented test village. */
function recordIn(folder: string): string {
  const record = join(folder, "hub.sqlite");
  seedFixtureRecord(record);
  return record;
}

// The floating widget (step 21), in this file so the package above is built
// once and never rebuilt by another worker while these read it.
test.describe("the floating widget", () => {
  // Desktop-like: a 2x screen, and no bob, so the pictures hold still.
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", viewport: { width: 760, height: 470 } });

  test("the widget draws the village on a see-through background", async ({ page }, testInfo) => {
    await openHarness(page, { wallpaper: false });
    await showRefresh(page, await widgetRefresh(recordIn(testInfo.outputPath("record"))));
    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "fresh");

    const island = await page.locator(".agent-hub-island").boundingBox();
    if (!island) throw new Error("The island isn't on the page");
    const picture = await page.screenshot({ omitBackground: true });
    const alphaAt = await page.evaluate(
      async ({ png, points }) => {
        const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not read the picture");
        context.drawImage(image, 0, 0);
        const scale = image.width / window.innerWidth;
        return points.map(([x, y]) => context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3]);
      },
      {
        png: picture.toString("base64"),
        points: [
          [10, 10], // the open desktop, far from the island
          [island.x + 1, island.y + 1], // the island's own corner: at most a trace of its shadow
          [island.x + island.width / 2, island.y + island.height / 2], // the plaza
          [island.x + 4, island.y + island.height / 2], // the soft edge of the ground
        ] as [number, number][],
      },
    );

    expect(alphaAt[0]).toBe(0);
    expect(alphaAt[1]).toBeLessThan(16);
    expect(alphaAt[2]).toBe(255);
    expect(alphaAt[3]).toBeGreaterThan(0);
    expect(alphaAt[3]).toBeLessThan(255);
  });

  test("the restart button reinstalls once, then reloads the widget so new code shows", async ({ page }) => {
    let restarts = 0;
    await openHarness(page, { wallpaper: false, onRestart: () => { restarts += 1; return ""; } });
    const restart = page.getByRole("button", { name: "Restart the widget" });
    await expect(restart).toBeVisible();

    const reloaded = page.waitForEvent("load");
    await restart.click();
    await reloaded;

    expect(restarts).toBe(1);
    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "loading");
  });

  // Step 56: the owner's hotkey (npm run hub:show) leaves a request; the refresh it wakes opens the close look.
  test("a show request opens the close look once; Esc still takes it back", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openHarness(page, { wallpaper: true });
    await showRefresh(page, await widgetRefresh(record));
    await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "no");

    requestShow(showRequestFileOf(record), new Date());
    const asked = await widgetRefresh(record);
    expect(JSON.parse(asked.output).closeLook).toBe(true);
    await showRefresh(page, asked);
    await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "yes");
    await expect(page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "no");
    // The same result handed over again, as Übersicht can, doesn't zoom again; nor does the next refresh, the request is used up.
    await showRefresh(page, asked);
    const next = await widgetRefresh(record);
    expect(JSON.parse(next.output).closeLook).toBeUndefined();
    await showRefresh(page, next);
    await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "no");
  });

  test("the corner handles say what they do in words on hover and keyboard focus", async ({ page }, testInfo) => {
    await openHarness(page, { wallpaper: true });
    await showRefresh(page, await widgetRefresh(recordIn(testInfo.outputPath("record"))));
    const tipOf = (name: string) =>
      page.getByRole("button", { name, exact: true }).evaluate((handle) => {
        const tip = getComputedStyle(handle, "::after");
        return { words: tip.content, visibility: tip.visibility };
      });
    const restart = page.getByRole("button", { name: "Restart the widget" });

    expect(await tipOf("Restart the widget")).toEqual({ words: '"Restart: rebuild and reload"', visibility: "hidden" });
    await restart.focus();
    expect(await tipOf("Restart the widget")).toEqual({ words: '"Restart: rebuild and reload"', visibility: "visible" });
    await restart.blur();

    await village(page).click();
    const shrink = page.getByRole("button", { name: "Back to the small village", exact: true });
    await shrink.hover();
    expect(await tipOf("Back to the small village")).toEqual({ words: '"Back to the small village (Esc)"', visibility: "visible" });
    await page.screenshot({ path: testInfo.outputPath("shrink-tip.png") });
    await restart.hover();
    expect(await tipOf("Restart the widget")).toEqual({ words: '"Restart: rebuild and reload"', visibility: "visible" });
    await page.screenshot({ path: testInfo.outputPath("restart-tip.png") });
  });

  test("the ledger docks under the village: one row per project, in the village's pixels", async ({ page }, testInfo) => {
    await openHarness(page, { wallpaper: true });
    const ledger = page.locator(".agent-hub-ledger");
    await expect(ledger).toBeHidden();
    await showRefresh(page, await widgetRefresh(recordIn(testInfo.outputPath("record"))));

    await expect(ledger).toBeVisible();
    await expect(ledger).toHaveAttribute("aria-label", /boxcutter: \d+ of \d+ steps/);
    await expect(ledger).toHaveAttribute("aria-label", /demo-day: no plan/);
    const [picture, rows] = [await village(page).boundingBox(), await ledger.boundingBox()];
    if (!picture || !rows) throw new Error("The village or its ledger isn't on the page");
    expect(rows.width).toBeCloseTo(picture.width, 0);
    expect(rows.y).toBeGreaterThanOrEqual(picture.y + picture.height);
  });

  test("a new line in the record shows on the next refresh, without a reload", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openHarness(page, { wallpaper: true });
    await showRefresh(page, await widgetRefresh(record));
    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "fresh");
    const before = await village(page).getAttribute("aria-label");
    expect(before).toMatch(/boxcutter: /);
    await page.evaluate(() => Object.assign(window, { sameLoad: true }));

    const store = openHubStore(record);
    try {
      const added = store.addLine({
        project: "boxcutter",
        agent: "night-owl",
        request: "WIDGET-1",
        step: "sort",
        what: "Sorting the late parcels",
        id: "widget-new-line",
        demo: false,
        status: "working",
        when: new Date(Date.parse(FROZEN_HUB_MOMENT) - 60_000).toISOString().replace(/\.000Z$/, "Z"),
      });
      expect(added.ok).toBe(true);
    } finally {
      store.close();
    }
    await showRefresh(page, await widgetRefresh(record));

    await expect(village(page)).not.toHaveAttribute("aria-label", before ?? "");
    await expect(village(page)).toHaveAttribute("aria-label", /boxcutter: \d+ agents? home, \d+ working/);
    expect(await page.evaluate(() => (window as unknown as { sameLoad?: boolean }).sameLoad)).toBe(true);

    // The preview the owner judges the look by: the island over a plain wallpaper.
    await page.screenshot({ path: PREVIEW });
  });

  test("a still village stops drawing, and a new line wakes it", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      const counted = window as unknown as { framesAsked: number };
      counted.framesAsked = 0;
      const ask = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) => {
        counted.framesAsked += 1;
        return ask(callback);
      };
    });
    const framesAsked = () => page.evaluate(() => (window as unknown as { framesAsked: number }).framesAsked);
    const float = page.locator(".agent-hub-float");
    const record = recordIn(testInfo.outputPath("record"));
    await openHarness(page, { wallpaper: true });
    await showRefresh(page, await widgetRefresh(record));
    await expect(float).toHaveAttribute("data-moving", "no", { timeout: 60_000 });

    const whenStill = await framesAsked();
    await page.waitForTimeout(400);
    expect(await framesAsked()).toBe(whenStill);

    // The same answer again is no news: the village stays still.
    await showRefresh(page, await widgetRefresh(record));
    await page.waitForTimeout(200);
    expect(await framesAsked()).toBe(whenStill);

    const store = openHubStore(record);
    try {
      const added = store.addLine({
        project: "boxcutter",
        agent: "night-owl",
        request: "WIDGET-2",
        step: "sort",
        what: "Sorting the early parcels",
        id: "widget-wake-line",
        demo: false,
        status: "working",
        when: new Date(Date.parse(FROZEN_HUB_MOMENT) - 30_000).toISOString().replace(/\.000Z$/, "Z"),
      });
      expect(added.ok).toBe(true);
    } finally {
      store.close();
    }
    await showRefresh(page, await widgetRefresh(record));
    await expect.poll(framesAsked).toBeGreaterThan(whenStill);
  });

  test("a failing command shows the village with no news, not a blank", async ({ page }, testInfo) => {
    await openHarness(page, { wallpaper: true });
    await showRefresh(page, await widgetRefresh(recordIn(testInfo.outputPath("record"))));
    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "fresh");

    // A folder where the record should be: the hub can't open it, so the command fails.
    const failed = await widgetRefresh(testInfo.outputPath("record"));
    expect(failed.error).toBeTruthy();
    await showRefresh(page, failed);

    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "unreachable");
    await expect(village(page)).toHaveAttribute("aria-label", NO_NEWS_LABEL);
    await expect(village(page)).toBeVisible();
    const look = await canvasLook(page);
    expect(look.middleAlpha).toBe(255);
    expect(look.colours).toBeGreaterThan(20);
  });
});

// The ask dialog inside the widget (step 51): the web plaza's dialog and
// letter, opened from an agent's "!". There is no desk screen.
test.describe("the asks in the widget", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", viewport: { width: 860, height: 760 } });
  // A held record makes the hub wait for it before it gives up.
  test.setTimeout(60_000);

  const ASKER = "boxcutter/checker";

  async function openWidgetOn(page: Page, record: string, options: Partial<HarnessOptions> = {}, canAnswer?: string[]): Promise<void> {
    await openHarness(page, { wallpaper: true, record, ...options });
    await showRefresh(page, await refreshOf(record, canAnswer));
    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "fresh");
  }

  /** The widget's refresh, told that `canAnswer` can take answers when given: no house in the test village can. */
  async function refreshOf(record: string, canAnswer?: string[]): Promise<CommandResult> {
    const result = await widgetRefresh(record);
    if (canAnswer === undefined) return result;
    return { output: JSON.stringify({ ...(JSON.parse(result.output) as object), canAnswer }) };
  }

  function asker(page: Page, key = ASKER) {
    return page.locator(`.agent-hub-spot[data-asker="${key}"]`);
  }

  function dialog(page: Page) {
    return page.getByRole("dialog").first();
  }

  test("the keyboard reaches the agent with an ask; Enter opens its dialog and letter, Escape closes them", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openWidgetOn(page, record);
    await expect(page.locator(".agent-hub-desk")).toHaveCount(0);
    await expect(asker(page)).toHaveAccessibleName("checker at boxcutter has 2 asks for you");

    for (let tab = 0; tab < 12 && !(await asker(page).evaluate((spot) => spot === document.activeElement)); tab += 1) await page.keyboard.press("Tab");
    await expect(asker(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();
    // Urgent first: the price is the ask it brings. No house in the test village can take answers, so it says so.
    await expect(dialog(page)).toContainText("Raise the price of the big box?");
    await expect(dialog(page)).toContainText(noDoorWordsFor("boxcutter"));
    await expect(dialog(page).locator(".ask-stamp")).toHaveCount(0);
    await expect(dialog(page).locator(".ask-preview")).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("widget-ask-dialog.png") });

    await page.keyboard.press("Enter");
    const letter = page.locator(".ask-letter");
    await expect(letter).toBeVisible();
    await expect(letter).toContainText("checker at boxcutter");
    await expect(letter).toContainText("Price");
    await page.screenshot({ path: testInfo.outputPath("widget-ask-letter.png") });

    // H12: plain words only, and no line id standing alone.
    const lineIds = (JSON.parse((await widgetRefresh(record)).output) as { projects: { waiting: { line: { id: string } }[] }[] }).projects.flatMap((project) =>
      project.waiting.map((item) => item.line.id),
    );
    for (const piece of await wordsOnScreen(page)) {
      expect(piece).not.toMatch(RULE_CODE);
      for (const id of lineIds) expect(piece).not.toMatch(new RegExp(`(?<![\\w-])${id}(?![\\w-])`));
    }

    await page.keyboard.press("Escape");
    await expect(letter).toHaveCount(0);
    await expect(dialog(page).locator(".ask-preview")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(asker(page)).toBeFocused();

    // The computer on the desk brings the first agent asking too.
    await page.getByRole("button", { name: "The computer on the desk" }).click();
    await expect(dialog(page)).toContainText("Raise the price of the big box?");
    await dialog(page).getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("an answer clears its \"!\" at once, and a double press sends one decision (H6)", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    const sent: string[] = [];
    const onDecide = async (command: string): Promise<string> => {
      sent.push(command);
      // Slow, so the second press lands while the first is still on its way.
      await new Promise((resolve) => setTimeout(resolve, 600));
      const asked = JSON.parse(command.slice(command.lastIndexOf(" '") + 2, -1)) as { project: string; lineId: string; choice: string };
      return JSON.stringify({
        outcome: "accepted",
        words: "Invented for this test.",
        answer: { ...asked, note: null, decidedAt: FROZEN_HUB_MOMENT, projectSaid: "accepted", reason: null },
      });
    };
    await openWidgetOn(page, record, { onDecide }, ["boxcutter"]);

    await asker(page).click();
    const go = dialog(page).locator("[data-stamp=go]");
    await expect(go).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("widget-ask-stamps.png") });
    await go.dblclick();
    await expect(dialog(page).getByRole("status")).toHaveText("Done. boxcutter took it.");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('"choice":"approve"');
    // No refresh has come yet: the agent now brings only its other ask.
    await expect(asker(page)).toHaveAccessibleName("checker at boxcutter has an ask for you");
    await dialog(page).getByRole("button", { name: "OK" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(asker(page)).toBeFocused();

    await asker(page).click();
    await expect(dialog(page)).toContainText("Send the new poster to the printer?");
    await dialog(page).locator("[data-stamp=go]").click();
    await expect(dialog(page).getByRole("status")).toHaveText("Done. boxcutter took it.");
    expect(sent).toHaveLength(2);
    // Nothing is left to ask, so its "!" and its button are gone, still before any refresh.
    await expect(asker(page)).toHaveCount(0);
    await dialog(page).getByRole("button", { name: "OK" }).click();
    await expect(page.getByRole("button", { name: "The computer on the desk" })).toBeFocused();
  });

  test("a project's own printed ask is brought by the house's own agent, with a red \"!\" when urgent", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    const store = openHubStore(record);
    try {
      const added = store.addLine({
        project: "demo-day",
        agent: SYSTEM_AGENT,
        request: "SHOP-9",
        step: "ask",
        what: "Close the shop early today?",
        id: "widget-printed-ask",
        demo: false,
        status: "needs_human",
        urgent: true,
        choices: [{ id: "approve", label: "Approve" }],
        when: new Date(Date.parse(FROZEN_HUB_MOMENT) - 60_000).toISOString().replace(/\.000Z$/, "Z"),
      });
      expect(added.ok).toBe(true);
    } finally {
      store.close();
    }
    await openWidgetOn(page, record);
    const house = asker(page, `demo-day/${houseAgentOf("demo-day")}`);
    await expect(house).toHaveAccessibleName("demo-day agent at demo-day has an ask for you");
    await expect(page.locator(`.agent-hub-spot[data-asker="demo-day/${SYSTEM_AGENT}"]`)).toHaveCount(0);

    // Its "!" is red: some of the mark over its head is the palette's ember.
    const box = (await house.boundingBox())!;
    const canvasBox = (await village(page).boundingBox())!;
    const scale = canvasBox.width / SCREEN_WIDTH;
    const top = Math.floor((box.y - canvasBox.y) / scale);
    const left = Math.floor((box.x - canvasBox.x) / scale);
    const colours = new Set<string>();
    for (let y = top; y < top + 12; y += 1) for (let x = left; x < left + Math.ceil(box.width / scale); x += 1) colours.add(await widgetColourAt(page, x, y));
    expect(colours).toContain(palette.ember);

    await house.click();
    await expect(dialog(page)).toContainText("DEMO-DAY AGENT");
    await expect(dialog(page)).toContainText("Close the shop early today?");
  });
});

// Step 24. No real house can be woken yet, so the test gives boxcutter a
// way to wake an invented stand-in agent (tests/hub/stand-in-agent.mjs) that
// reports through the hub's MCP server. It plays the run command's part with
// that list, the way the other tests play Übersicht's run().
test.describe("the run button in the widget", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", viewport: { width: 760, height: 470 } });
  test.setTimeout(60_000);

  const HOUSE = "boxcutter";
  const STAND_IN = join(REPO, "tests", "hub", "stand-in-agent.mjs");

  test("one press wakes the stand-in once, a press during the run does nothing, and the village shows its report", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    const runsFolder = testInfo.outputPath("runs");
    const projectFolder = testInfo.outputPath("stand-in-project");
    mkdirSync(projectFolder, { recursive: true });
    // Only a crew member with a shelf may report, so the stand-in gets one beside the test's record.
    mkdirSync(join(dirname(record), "crew-school", "stand-in"), { recursive: true });
    const holdUntil = testInfo.outputPath("let-it-report");
    const standInHouses: WakeableHouseEntry[] = houses.map((entry) =>
      "project" in entry && entry.project === HOUSE
        ? { ...entry, wake: { kind: "project command", folder: projectFolder, command: [process.execPath, STAND_IN, HOUSE, holdUntil] } }
        : entry,
    );
    const presses: string[] = [];
    const onRun = (command: string) => {
      presses.push(command);
      expect(command).toBe(runCommandFor(widgetRunCommand(REPO, dirname(process.execPath)), HOUSE));
      const desk = { houses: standInHouses, runsFolder, launch: carryingLauncher(environmentFor(record)), now: new Date() };
      return JSON.stringify(startRun(desk, [HOUSE]));
    };
    const refreshWithRuns = async () => {
      const village = JSON.parse((await widgetRefresh(record)).output) as object;
      await showRefresh(page, { output: JSON.stringify({ ...village, runs: runStatus(standInHouses, runsFolder) }) });
    };
    const runButton = page.locator(".agent-hub-run");

    await openHarness(page, { wallpaper: true, record, onRun });
    // The real list: no house can be woken, so there is no button.
    await showRefresh(page, await widgetRefresh(record));
    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "fresh");
    await expect(runButton).toHaveCount(0);

    // Refreshing, again and again, starts nothing.
    for (let refresh = 0; refresh < 3; refresh += 1) await refreshWithRuns();
    await expect(runButton).toHaveCount(1);
    await expect(page.getByRole("button", { name: `Run ${HOUSE}'s agent (never run).` })).toBeVisible();
    expect(presses).toHaveLength(0);

    await runButton.click();
    await expect(runButton).toHaveAttribute("aria-disabled", "true");
    await expect(runButton).toContainText("Running");
    await expect.poll(() => presses.length).toBe(1);
    // Forced: the button says it is disabled, and the press must still do nothing.
    await runButton.click({ force: true });
    await refreshWithRuns();
    await expect(page.getByRole("button", { name: `${HOUSE}'s agent is running (ran just now).` })).toBeVisible();
    await runButton.click({ force: true });
    expect(presses).toHaveLength(1);

    writeFileSync(holdUntil, "");
    await expect.poll(() => runStatus(standInHouses, runsFolder)[0].running, { timeout: 15_000 }).toBe(false);
    await refreshWithRuns();
    await expect(page.getByRole("button", { name: `Run ${HOUSE}'s agent (ran just now).` })).toBeVisible();
    await expect(runButton).toHaveAttribute("aria-disabled", "false");

    const village = JSON.parse((await widgetRefresh(record)).output) as { projects: { project: string; agents: { name: string; latest: { what: string } }[] }[] };
    const standIn = village.projects.find((house) => house.project === HOUSE)?.agents.find((agent) => agent.name === "stand-in");
    expect(standIn?.latest.what).toMatch(/The stand-in woke up in .* and reported in\./);
    expect(presses).toHaveLength(1);
  });
});

// Step 50: clicking a house in the close look opens a chat with its crew (step 54).
test.describe("talking to a house's crew in the widget", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", viewport: { width: 760, height: 470 } });

  /** A fake `claude` first on PATH, and an invented crew: it answers from canned lines and never calls anything. */
  function fakeClaudeIn(folder: string): Record<string, string> {
    const bin = join(folder, "bin");
    const claudeHome = join(folder, "claude-home");
    mkdirSync(bin, { recursive: true });
    mkdirSync(claudeHome, { recursive: true });
    writeInventedCrew(claudeHome);
    writeFileSync(join(bin, "claude"), `#!${process.execPath}\nimport(${JSON.stringify(join(REPO, "tests", "hub", "fake-claude.mjs"))});\n`);
    chmodSync(join(bin, "claude"), 0o755);
    // HUB_NOTIFIER off: a test never posts a real macOS notice.
    return { PATH: `${bin}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: claudeHome, HUB_NOTIFIER: "" };
  }

  const LONG_NEXT_STEP = "3. Tape gun — fix the jam by checking the real roll width before every single cut, then trying it on the warehouse floor with the night crew";

  /** Three Node processes start before a request can show, which takes over 5 seconds on a busy Mac. */
  const REQUEST_ARRIVES_IN_MS = 15_000;

  const outsideFolders: string[] = [];
  test.afterEach(() => {
    for (const folder of outsideFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  /** A house may touch every worktree of its checkout, so with this repo in a worktree, anything in test-results would need no yes. */
  function projectsOutsideTheRepo(): string {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "widget-projects-")));
    outsideFolders.push(folder);
    return folder;
  }

  /** The same path every run, for the test whose picture shows it. */
  function steadyProjectsOutsideTheRepo(): string {
    const folder = join(realpathSync("/tmp"), "agent-hub-widget-projects");
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    outsideFolders.push(folder);
    return folder;
  }

  /** What the fake claude's "read the plan" asks for: a plan beside the house, so it needs a yes and the card shows its whole path. */
  function planBesideTheHouse(projects: string, deep = ""): string {
    return join(projects, "shared", deep, "PLAN.md");
  }

  /** Moves boxcutter, on the test's own street, into a copy of its invented plan whose next step has a long name. */
  function boxcutterWithLongNextStep(record: string, folder: string): void {
    const boxcutter = join(folder, "boxcutter");
    mkdirSync(boxcutter, { recursive: true });
    const plan = readFileSync(join(REPO, SCRIPTED_PLANS_FOLDER, "boxcutter", "PLAN.md"), "utf8");
    writeFileSync(join(boxcutter, "PLAN.md"), plan.replace("### 3. Tape gun", `### ${LONG_NEXT_STEP}`));
    // Its own repo, so the status strip reads this folder's git, never the hub's own.
    execFileSync("git", ["init", "-q", boxcutter]);
    const { street } = liveStreet({ [HUB_DATABASE_PATH_VARIABLE]: record, [HUB_PROJECTS_FOLDERS_VARIABLE]: join(REPO, SCRIPTED_PLANS_FOLDER) });
    const moved = street.map((house) => (house.project === "boxcutter" ? { ...house, folder: boxcutter } : house));
    writeFileSync(streetFileOf(record), `${JSON.stringify({ street: moved }, null, 2)}\n`);
  }

  test("a house opens its crew's chat with the whole plan on top; each message is answered by the agent it is for, Esc closes, and reopening shows the history", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    boxcutterWithLongNextStep(record, testInfo.outputPath("projects"));
    const fullViews: string[] = [];
    await openHarness(page, {
      wallpaper: true,
      record,
      chatEnvironment: fakeClaudeIn(testInfo.outputPath("chat")),
      onFullView: (command) => (fullViews.push(command), JSON.stringify({ sent: true })),
    });
    await page.setViewportSize(ROOMY_SCREEN);
    await showRefresh(page, await widgetRefresh(record));
    const house = page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true });
    await expect(house).toBeHidden();
    await village(page).click();
    await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "yes");

    await house.click();
    const chat = page.getByRole("dialog", { name: "Chat with the boxcutter crew" });
    await expect(chat).toBeVisible();
    await expect(chat.locator("h2")).toHaveText("boxcutter crew");
    // The invented plan in e2e/plans, its next step's name made long: its text kept whole, never cut with "…".
    await expect(chat.locator(".agent-hub-chat-plan p")).toHaveText(["Working on step 2. Parcel labels · 1 of 3 done"]);
    const field = chat.getByRole("textbox", { name: "Message to the boxcutter crew" });
    await expect(field).toBeFocused();
    // Never a password field: Secure Event Input would mute the owner's key sounds.
    expect(await field.evaluate((element) => element.tagName)).toBe("TEXTAREA");
    await expect(field).not.toHaveAttribute("type", "password");

    // Docked beside the island, outside it; the camera glides in close to the house, then the chat shows.
    await expect(chat).toHaveAttribute("data-docked", "beside");
    const lens = page.locator(".agent-hub-lens");
    await expect(lens).toHaveAttribute("data-zoom", "3.00");
    await expect(chat).toHaveAttribute("data-arriving", "no");
    await expect.poll(() => chatSitsBesideIsland(page)).toBe(true);
    // The plan lines wrap instead of being cut off sideways, the whole line in the title.
    for (const line of await chat.locator(".agent-hub-chat-plan p").all()) {
      expect(await line.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expect(line).toHaveAttribute("title", (await line.textContent()) ?? "");
    }
    // The text box fills the row beside Send, dark like the panel, with light words.
    const [form, send] = await Promise.all([chat.locator("form").boundingBox(), chat.getByRole("button", { name: "Send" }).boundingBox()]);
    const box = await field.boundingBox();
    if (!form || !send || !box) throw new Error("The chat's form isn't on screen.");
    expect(box.x).toBeCloseTo(form.x, 0);
    expect(box.x + box.width).toBeGreaterThan(send.x - 8);
    const rgb = (hex: string) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;
    expect(await field.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(rgb(palette.night));
    expect(await field.evaluate((element) => getComputedStyle(element).color)).toBe(rgb(palette.cream));
    // A click on the text box reaches it: nothing of the island lies over the panel.
    await chat.locator("h2").click();
    await field.click();
    await expect(field).toBeFocused();

    await page.keyboard.type("build the login page");
    await page.keyboard.press("Shift+Enter");
    await expect(field).toHaveValue("build the login page\n");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    const conversation = chat.getByRole("log");
    await expect(conversation).toContainText("You said: build the login page");
    await expect(field).toHaveValue("");
    for (const message of ["is this plan any good", "mello, review it"]) {
      await expect(chat.getByRole("status")).toHaveText("");
      await page.keyboard.type(message);
      await page.keyboard.press("Enter");
      await expect(conversation).toContainText(`You said: ${message}`);
    }
    await expect(chat.getByRole("status")).toHaveText("");
    const said = [
      "Youbuild the login page",
      "Hexx · builderYou said: build the login page",
      "Youis this plan any good",
      "Jig · skepticYou said: is this plan any good",
      "Youmello, review it",
      "Mello · reviewerYou said: mello, review itSimplifyElaborateTeach me",
    ];
    await expect(conversation.locator("li")).toHaveText(said);
    // "Who got it" shows a moment after each send, then goes.
    await expect(chat.getByRole("button", { name: "Give it to someone else" })).toBeHidden({ timeout: 10_000 });
    await expect(chat).toHaveScreenshot("widget-chat-2x.png", { maxDiffPixels: 0, threshold: 0 });
    await page.screenshot({ path: join(REPO, "docs", "screenshots", "widget-chat.png") });

    await page.keyboard.press("Escape");
    await expect(chat).toBeHidden();
    await expect(house).toBeFocused();
    await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "yes");
    // The camera stays where the chat left it: the owner walks on from there.
    await expect(lens).toHaveAttribute("data-zoom", "3.00");
    const picture = await page.locator(".agent-hub-window").boundingBox();
    if (!picture) throw new Error("The widget shows no village window");
    // A mouse wheel zooms toward the pointer; a two-finger scroll walks the picture.
    await page.mouse.move(picture.x + picture.width / 2, picture.y + picture.height / 2);
    await page.mouse.wheel(0, 400);
    await expect.poll(async () => Number(await lens.getAttribute("data-zoom"))).toBeLessThan(3);
    const zoomedOut = await lens.getAttribute("style");
    await page.mouse.wheel(0, -200);
    await page.mouse.down();
    await page.mouse.move(picture.x + picture.width / 2 + 60, picture.y + picture.height / 2 + 30, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => lens.getAttribute("style")).not.toBe(zoomedOut);
    // A drag that walked the camera is not a click: no chat opened under the pointer.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const zoomNow = () => lens.getAttribute("data-zoom");
    // The wheel's zoom has finished easing once it reads the same a moment apart.
    await expect
      .poll(async () => {
        const before = await zoomNow();
        await page.waitForTimeout(150);
        return before === (await zoomNow());
      })
      .toBe(true);
    const zoomBeforeSwipe = await zoomNow();
    const beforeSwipe = await lens.getAttribute("style");
    for (let swipe = 0; swipe < 4; swipe += 1) await page.locator(".agent-hub-window").dispatchEvent("wheel", { deltaX: 0, deltaY: 3, deltaMode: 0 });
    await expect.poll(() => lens.getAttribute("style")).not.toBe(beforeSwipe);
    await expect(lens).toHaveAttribute("data-zoom", zoomBeforeSwipe ?? "");

    await house.focus();
    await page.keyboard.press("Enter");
    await expect(conversation.locator("li")).toHaveText(said);

    await chat.getByRole("button", { name: "Open the full view" }).click();
    await expect(chat.getByRole("status")).toHaveText("Opened in Terminal.");
    expect(fullViews).toHaveLength(1);
    expect(fullViews[0]).toMatch(/ open 'boxcutter'$/);

    await chat.getByRole("button", { name: "Close the chat" }).click();
    await expect(chat).toBeHidden();
    await expect(house).toBeFocused();
  });

  test("on a screen too small for both side by side, the chat covers the island's far side instead", async ({ page }, testInfo) => {
    await openHarness(page, { wallpaper: true, chatEnvironment: fakeClaudeIn(testInfo.outputPath("chat")) });
    await showRefresh(page, await widgetRefresh(recordIn(testInfo.outputPath("record"))));
    await village(page).click();
    await page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true }).click();
    const chat = page.getByRole("dialog", { name: "Chat with the boxcutter crew" });
    await expect(chat).toHaveAttribute("data-docked", "over");
    const field = chat.getByRole("textbox");
    await expect(field).toBeFocused();
    await expect.poll(() => wholeVillageFits(page, { width: 760, height: 470 })).toBe(true);
    const [panel, island] = await Promise.all([chat.boundingBox(), page.locator(".agent-hub-island").boundingBox()]);
    if (!panel || !island) throw new Error("The chat or the island isn't on screen.");
    expect(panel.x).toBeGreaterThanOrEqual(island.x);
    expect(panel.x + panel.width).toBeLessThanOrEqual(island.x + island.width + 0.5);
    expect(panel.y + panel.height).toBeLessThanOrEqual(470);
    expect(panel.width).toBeGreaterThan(island.width * 0.5);
    await field.click();
    await expect(field).toBeFocused();
  });

  test("a command the house's rule refuses comes back with a note", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openHarness(page, { wallpaper: true, record, chatEnvironment: fakeClaudeIn(testInfo.outputPath("chat")) });
    await showRefresh(page, await widgetRefresh(record));
    await village(page).click();
    await page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true }).click();
    const chat = page.getByRole("dialog", { name: "Chat with the boxcutter crew" });
    await chat.getByRole("textbox").fill("please git push");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.getByRole("log")).toContainText("I can't push from here.");
    await expect(chat.getByRole("status")).toHaveText(DENIED_WORDS);
  });

  // Step 60: the owner sends screenshots, often with no words.
  test("a screenshot pasted or dropped into the box goes to Sora with no words, and shows as a thumbnail on the owner's turn", async ({ page }, testInfo) => {
    const { chat } = await openBoxcutterChat(page, testInfo);
    const field = chat.getByRole("textbox");
    const tinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    await field.evaluate((element, base64) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], "shot.png", { type: "image/png" }));
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, tinyPng);
    await expect(chat.getByText("Screenshot attached")).toBeVisible();
    await chat.getByRole("button", { name: "Remove the screenshot" }).click();
    await expect(chat.getByText("Screenshot attached")).toBeHidden();

    await chat.evaluate((element, base64) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], "shot.png", { type: "image/png" }));
      element.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }, tinyPng);
    await expect(chat.getByText("Screenshot attached")).toBeVisible();
    await field.press("Enter");
    const owner = chat.getByRole("log").locator("li").first();
    await expect(chat.getByRole("log").locator("li").last()).toContainText("Sora · designer");
    await expect(owner.getByRole("img", { name: "Screenshot" })).toHaveAttribute("src", `data:image/png;base64,${tinyPng}`);
    await expect(chat.getByText("Screenshot attached")).toBeHidden();
    await expect(chat.getByRole("status")).toHaveText("");

    // Opened again, the thumbnail is still there.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true }).click();
    await expect(chat.getByRole("log").locator("li").first().getByRole("img", { name: "Screenshot" })).toHaveAttribute("src", `data:image/png;base64,${tinyPng}`);
  });

  async function openBoxcutterChat(page: Page, testInfo: TestInfo, onSound?: (command: string) => void, projects = projectsOutsideTheRepo()) {
    const record = recordIn(testInfo.outputPath("record"));
    boxcutterWithLongNextStep(record, projects);
    await openHarness(page, { wallpaper: true, record, chatEnvironment: fakeClaudeIn(testInfo.outputPath("chat")), onSound });
    await page.setViewportSize(ROOMY_SCREEN);
    await showRefresh(page, await widgetRefresh(record));
    await village(page).click();
    const house = page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true });
    await house.click();
    return { house, chat: page.getByRole("dialog", { name: "Chat with the boxcutter crew" }) };
  }

  // Step 55: closing only hides the panel; the reply keeps going until it ends or Stop stops it.
  test("a reply keeps going when the panel closes, reopening shows its progress, and Stop stops it", async ({ page }, testInfo) => {
    const { house, chat } = await openBoxcutterChat(page, testInfo);
    await chat.getByRole("textbox").fill("be slow");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.getByRole("status")).toHaveText("Hexx is on it...");
    await expect(chat.getByRole("log").locator("li").last()).toHaveText("Hexx · builderThinking");
    const stop = chat.getByRole("button", { name: "Stop the reply" });
    await expect(stop).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(chat).toBeHidden();
    await house.click();
    await expect(chat).toBeVisible();
    await expect(chat.getByRole("log").locator("li")).toHaveText(["Yoube slow", "Hexx · builderThinking"]);
    await expect(chat.getByRole("status")).toHaveText("Hexx is on it...");

    await chat.getByRole("button", { name: "Close the chat" }).click();
    await expect(chat).toBeHidden();
    await house.click();
    await stop.click();
    await expect(chat.getByRole("status")).toHaveText(STOPPED_WORDS);
    await expect(stop).toBeHidden();
    await expect(chat.getByRole("log").locator("li").first()).toHaveText("Yoube slow");
  });

  // Steps 58 and 59: the header's pixel speaker opens a volume slider; a change chimes once, and the widget remembers it.
  test("the speaker in the chat's header shows its glyph and opens a volume slider that previews and is remembered", async ({ page }, testInfo) => {
    const sounds: string[] = [];
    const { house, chat } = await openBoxcutterChat(page, testInfo, (command) => sounds.push(command));
    const speaker = chat.getByRole("button", { name: "Sound volume" });
    // The glyph paints: the button looks different with its pixels taken away.
    const glyph = speaker.locator(".agent-hub-speaker");
    const glyphBox = await glyph.boundingBox();
    expect(glyphBox?.width).toBe(16);
    expect(glyphBox?.height).toBe(14);
    const drawn = await speaker.screenshot();
    await glyph.evaluate((element) => ((element.firstElementChild as HTMLElement).style.visibility = "hidden"));
    const blank = await speaker.screenshot();
    await glyph.evaluate((element) => ((element.firstElementChild as HTMLElement).style.visibility = ""));
    expect(drawn.equals(blank)).toBe(false);

    await expect(speaker).toHaveAttribute("aria-expanded", "false");
    await speaker.click();
    await expect(speaker).toHaveAttribute("aria-expanded", "true");
    const slider = chat.getByRole("slider", { name: "Sound volume" });
    await expect(slider).toBeFocused();
    await expect(slider).toHaveValue("50");
    await expect(slider).toHaveAttribute("step", "10");
    const before = sounds.length;
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveValue("70");
    await expect(slider).toHaveAttribute("aria-valuetext", "70%");
    // One reply chime per change, played by afplay from the widget's sounds folder.
    const chime = (gain: string) => `/usr/bin/afplay -v ${gain} '${join(HARNESS_SOUNDS, "reply.wav")}' >/dev/null 2>&1 &`;
    await expect.poll(() => sounds.slice(before)).toEqual([chime("0.46"), chime("0.59")]);
    await page.keyboard.press("Escape");
    await expect(slider).toBeHidden();
    await expect(speaker).toBeFocused();
    await expect(chat).toBeVisible();
    // A send blips, and the reply that lands chimes: each its own file.
    const sound = (name: string) => `/usr/bin/afplay -v 0.59 '${join(HARNESS_SOUNDS, `${name}.wav`)}' >/dev/null 2>&1 &`;
    await chat.getByRole("textbox").fill("hello");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect.poll(() => sounds.slice(before + 2)).toEqual([sound("send"), sound("reply")]);

    await page.reload();
    await showRefresh(page, await widgetRefresh(join(testInfo.outputPath("record"), "hub.sqlite")));
    await village(page).click();
    await house.click();
    await speaker.click();
    await expect(slider).toHaveValue("70");
    await slider.fill("0");
    await expect(slider).toHaveAttribute("aria-valuetext", "Muted");
    await expect(speaker).toHaveAttribute("data-on", "no");
  });

  test("the text box's border pulses while the owner types and settles back once they stop", async ({ page }, testInfo) => {
    const { chat } = await openBoxcutterChat(page, testInfo);
    const field = chat.getByRole("textbox");
    // Off for reduced motion, as this group runs.
    await field.press("a");
    await expect(chat).not.toHaveAttribute("data-typing", "yes");
    await field.fill("");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const look = () => field.evaluate((element) => `${getComputedStyle(element).borderTopColor} | ${getComputedStyle(element).boxShadow}`);
    await field.focus();
    // The focus ring's own ease, done.
    await page.waitForTimeout(400);
    const calm = await look();
    await page.keyboard.type("bet, ship", { delay: 40 });
    await expect(chat).toHaveAttribute("data-typing", "yes");
    expect(await look()).not.toBe(calm);
    // Within about a second of the last key it is plain glass again.
    await expect(chat).not.toHaveAttribute("data-typing", "yes", { timeout: 2000 });
    await expect.poll(look, { timeout: 2000 }).toBe(calm);
  });

  test("step 58's mute carries over as volume 0", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      if (localStorage.getItem("agent-hub-chat-volume") === null) localStorage.setItem("agent-hub-chat-sounds", "off");
    });
    const { chat } = await openBoxcutterChat(page, testInfo);
    await chat.getByRole("button", { name: "Sound volume" }).click();
    await expect(chat.getByRole("slider", { name: "Sound volume" })).toHaveValue("0");
    expect(await page.evaluate(() => [localStorage.getItem("agent-hub-chat-volume"), localStorage.getItem("agent-hub-chat-sounds")])).toEqual(["0", null]);
  });

  test("a request that needs a yes shows who wants what, with Allow and Deny only the owner clicks", async ({ page }, testInfo) => {
    const sounds: string[] = [];
    const projects = steadyProjectsOutsideTheRepo();
    const plan = planBesideTheHouse(projects);
    const { chat } = await openBoxcutterChat(page, testInfo, (command) => sounds.push(command), projects);
    const field = chat.getByRole("textbox");
    await field.fill("read the plan");
    await field.press("Enter");
    const request = chat.getByRole("group", { name: `Jig wants to read ${plan}` });
    await expect(request).toBeVisible({ timeout: REQUEST_ARRIVES_IN_MS });
    await expect.poll(() => sounds.map((command) => command.match(/\/(\w+)\.wav'/)?.[1])).toEqual(["open", "send", "approval"]);
    await expect(request).toContainText(`Jig wants to read ${plan}`);
    // Step 65: exactly what Allow approves in a chip, filled green for a read-only ask, and the "!" in a full clock.
    await expect(request.locator("code")).toHaveText(plan);
    await expect(request).toHaveAttribute("data-risk", "read");
    await expect(request.locator(".agent-hub-chat-clock")).toHaveAttribute("data-late", "no");
    expect(await request.locator(".agent-hub-chat-clock").evaluate((element) => (element as HTMLElement).style.getPropertyValue("--left"))).toBe("1");
    // The card says it already.
    await expect(chat.getByRole("status")).toHaveText("");
    await request.getByRole("button", { name: "Allow" }).click();
    await expect(chat.getByRole("log").locator("li").last()).toHaveText("Jig · skepticI read PLAN.md.SimplifyElaborateTeach me");
    await expect(request).toBeHidden();
    await expect(chat.getByRole("status")).toHaveText("");

    await field.fill("read the plan again");
    await field.press("Enter");
    await expect(request).toBeVisible({ timeout: REQUEST_ARRIVES_IN_MS });
    await page.mouse.move(0, 0);
    await expect(chat.getByRole("button", { name: "Give it to someone else" })).toBeHidden({ timeout: 10_000 });
    await expect(chat).toHaveScreenshot("widget-chat-approval-2x.png", { maxDiffPixels: 0, threshold: 0 });
    await request.getByRole("button", { name: "Deny" }).click();
    await expect(chat.getByRole("log").locator("li").last()).toHaveText(`Jig · skepticI couldn't read PLAN.md: ${OWNER_SAID_NO_WORDS}SimplifyElaborateTeach me`);
    await expect(chat.getByRole("status")).toHaveText(DENIED_WORDS);
  });

  test("any house's request also pops up big in the middle of the screen until Allow or Deny; Esc doesn't answer it", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    const projects = projectsOutsideTheRepo();
    const plan = planBesideTheHouse(projects);
    boxcutterWithLongNextStep(record, projects);
    await openHarness(page, { wallpaper: true, record, chatEnvironment: fakeClaudeIn(testInfo.outputPath("chat")) });
    await page.setViewportSize(ROOMY_SCREEN);
    const fresh = await widgetRefresh(record);
    await showRefresh(page, fresh);
    await village(page).click();
    await page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true }).click();
    const chat = page.getByRole("dialog", { name: "Chat with the boxcutter crew" });
    await chat.getByRole("textbox").fill("read the plan");
    await chat.getByRole("textbox").press("Enter");
    await expect(chat.getByRole("group", { name: `Jig wants to read ${plan}` })).toBeVisible({ timeout: REQUEST_ARRIVES_IN_MS });

    // The news says a house is waiting on a yes.
    const lines = fresh.output.trim().split("\n");
    const news = { ...JSON.parse(lines.pop()!), approvalsWaiting: ["boxcutter"] };
    await showRefresh(page, { output: [...lines, JSON.stringify(news)].join("\n") });
    const popup = page.getByRole("alertdialog", { name: "Jig wants to read your plan outside this project" });
    await expect(popup).toBeVisible();
    await expect(popup).toContainText("boxcutter");
    await expect(popup.locator(".agent-hub-popup-agent")).toHaveText("Jig");
    const box = (await popup.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - ROOMY_SCREEN.width / 2)).toBeLessThan(2);
    await popup.getByRole("button", { name: "See details" }).click();
    await expect(popup.locator("pre")).toHaveText(`Jig wants to read ${plan}`);
    await page.keyboard.press("Escape");
    await expect(popup).toBeVisible();
    await popup.getByRole("button", { name: "Allow" }).click();
    await expect(popup).toBeHidden();
    await expect(chat.getByRole("log").locator("li").last()).toHaveText("Jig · skepticI read PLAN.md.SimplifyElaborateTeach me");
  });

  test("a request too long for the card can't be allowed until its whole text is opened; Deny always works", async ({ page }, testInfo) => {
    const projects = projectsOutsideTheRepo();
    const plan = planBesideTheHouse(projects, "deep/".repeat(50));
    const { chat } = await openBoxcutterChat(page, testInfo, undefined, projects);
    const field = chat.getByRole("textbox");
    await field.fill("read the long plan");
    await field.press("Enter");
    const request = chat.locator(".agent-hub-chat-approval").filter({ hasText: `Jig wants to read ${join(projects, "shared", "deep")}` });
    await expect(request).toBeVisible({ timeout: REQUEST_ARRIVES_IN_MS });
    const [allow, deny] = [request.getByRole("button", { name: "Allow" }), request.getByRole("button", { name: "Deny" })];
    expect(await request.locator("button").evaluateAll((buttons) => buttons.map((button) => button.textContent))).toEqual(["", "Allow", "Deny"]);
    await expect(allow).toHaveAttribute("aria-disabled", "true");
    await expect(deny).not.toHaveAttribute("aria-disabled", "true");
    // A click on the locked Allow sends nothing: an answer would lock Deny too (Playwright itself won't click a disabled button).
    await allow.dispatchEvent("click");
    await expect(deny).not.toHaveAttribute("aria-disabled", "true");
    await expect(request).toBeVisible();
    const whole = request.locator("pre");
    await expect(whole).toBeHidden();
    const more = request.getByRole("button", { name: "Show the whole request" });
    await more.click();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(whole).toHaveText(`Jig wants to read ${plan}`);
    await expect(allow).not.toHaveAttribute("aria-disabled", "true");
    await allow.click();
    await expect(chat.getByRole("log").locator("li").last()).toHaveText("Jig · skepticI read PLAN.md.SimplifyElaborateTeach me");
    await expect(request).toBeHidden();

    await field.fill("read the long plan again");
    await field.press("Enter");
    await expect(request).toBeVisible({ timeout: REQUEST_ARRIVES_IN_MS });
    await expect(request.getByRole("button", { name: "Allow" })).toHaveAttribute("aria-disabled", "true");
    await request.getByRole("button", { name: "Deny" }).click();
    await expect(chat.getByRole("log").locator("li").last()).toHaveText(`Jig · skepticI couldn't read PLAN.md: ${OWNER_SAID_NO_WORDS}SimplifyElaborateTeach me`);
  });

  /** A tiny web server running from `folder`, as a dev server would; resolves with its port and a way to stop it. */
  async function serverIn(folder: string): Promise<{ port: number; stop: () => void }> {
    mkdirSync(folder, { recursive: true });
    const server = spawn(process.execPath, ["-e", "const s = require('node:http').createServer(); s.listen(0, '127.0.0.1', () => console.log(s.address().port));"], {
      cwd: folder,
      // Not the test runner's own NODE_OPTIONS: its loader would run in the server too.
      env: { PATH: process.env.PATH },
    });
    let printed = "";
    const port = await new Promise<number>((resolve, reject) => {
      // A server that never says its port is stopped, never left running after the test.
      const late = setTimeout(() => (server.kill(), reject(new Error(`The test server said only: ${printed}`))), 5000);
      server.stdout.on("data", (data) => {
        printed += String(data);
        const said = /^(\d+)$/m.exec(printed);
        if (said) (clearTimeout(late), resolve(Number(said[1])));
      });
    });
    return { port, stop: () => server.kill() };
  }

  // Step 60b: the chat fits how the owner works.
  test("the status strip, the quick buttons, Resume, the pinned phone link with its QR code, and Simplify / Elaborate", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    const projects = testInfo.outputPath("projects");
    boxcutterWithLongNextStep(record, projects);
    const server = await serverIn(join(projects, "boxcutter", "web"));
    try {
      await openHarness(page, { wallpaper: true, record, chatEnvironment: fakeClaudeIn(testInfo.outputPath("chat")) });
      await page.setViewportSize(ROOMY_SCREEN);
      await showRefresh(page, await widgetRefresh(record));
      await village(page).click();
      await page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true }).click();
      const chat = page.getByRole("dialog", { name: "Chat with the boxcutter crew" });
      const log = chat.getByRole("log");

      // The strip in plain words; the step is in the plan line, so it is left out here.
      const strip = chat.locator(".agent-hub-chat-status");
      await expect(strip).toHaveAttribute("title", `Step 2 · 1 changed · not pushed yet · server :${server.port} up`);
      await expect(strip.locator("[data-tone]")).toHaveText(["1 file changed, not saved", "not on GitHub yet", "site running"]);
      const quick = chat.locator(".agent-hub-chat-quick button:visible");
      // Step 65: looks on the left, what commits or pushes on the right, a gap between.
      await expect(quick).toHaveText(["Next step", "What's left", "Phone link", "Make space", "Commit + push", "Parallel"]);
      const [row, phone, commit, parallelBox] = await Promise.all(
        [chat.locator(".agent-hub-chat-quick"), chat.getByRole("button", { name: /^Make space/ }), chat.getByRole("button", { name: "Commit + push" }), chat.getByRole("button", { name: "Parallel", exact: true })].map((each) => each.boundingBox()),
      );
      expect(parallelBox!.x + parallelBox!.width).toBeCloseTo(row!.x + row!.width, 0);
      expect(commit!.y > phone!.y + phone!.height || commit!.x - (phone!.x + phone!.width) >= 12).toBe(true);

      // A button sends its fixed message to the builder; the owner's turn shows the button's words.
      await page.keyboard.type("is this plan any good");
      await page.keyboard.press("Enter");
      await expect(log.locator("li").last()).toHaveText("Jig · skepticYou said: is this plan any goodSimplifyElaborateTeach me");
      await chat.getByRole("button", { name: "What's left" }).click();
      await expect(log.locator("li").nth(2)).toHaveText("YouWhat's left");
      await expect(log.locator("li").last()).toContainText("Hexx · builder");

      // Disabled while a reply runs; Resume shows once it is stopped, and goes to whoever gave it.
      await chat.getByRole("textbox").fill("be slow");
      await chat.getByRole("button", { name: "Send" }).click();
      // Make space stays on: clearing the screen while waiting is fine.
      const asks = chat.locator('.agent-hub-chat-quick button:visible:not([data-ask="space"])');
      await expect(asks).toHaveCount(5);
      for (const button of await asks.all()) await expect(button).toHaveAttribute("aria-disabled", "true");
      await expect(log.locator("li").last()).toHaveText("Hexx · builderThinking");
      await chat.getByRole("button", { name: "Stop the reply" }).click();
      await expect(chat.getByRole("status")).toHaveText(STOPPED_WORDS);
      // Step 65: the end-of-reply card, with how it ended and one big Resume.
      const endCard = chat.locator(".agent-hub-chat-end");
      await expect(endCard).toBeVisible();
      await expect(endCard).toHaveAttribute("aria-label", /^Stopped/);
      const resume = endCard.getByRole("button", { name: "Resume" });
      await expect(resume).toBeVisible();
      await resume.click();
      await expect(log.locator("li").last()).toHaveText("Hexx · builderYou said: Hexx, pick up where you left off.SimplifyElaborateTeach me");
      await expect(resume).toBeHidden();
      await expect(endCard).toBeHidden();

      // Phone link: the reply's tunnel link pins at the top with a QR code of it.
      const link = "https://quiet-river-maple-stone.trycloudflare.com";
      await chat.getByRole("button", { name: "Phone link" }).click();
      const pinned = chat.getByRole("group", { name: "Phone link" });
      await expect(pinned).toBeVisible();
      await expect(pinned).toContainText(link);
      await expect(log.locator("li").nth(-2)).toHaveText("YouPhone link");
      // The pin takes room from the history, and the newest turn stays in view.
      await expect.poll(() => log.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThanOrEqual(1);
      const modules = qrModulesOf(link)!;
      const drawnModules = await pinned.getByRole("img", { name: "QR code of the phone link" }).evaluate((canvas: HTMLCanvasElement, size) => {
        const pen = canvas.getContext("2d")!;
        const unit = canvas.width / (size + 8);
        return Array.from({ length: size }, (_, y) =>
          Array.from({ length: size }, (_, x) => pen.getImageData(Math.floor((x + 4.5) * unit), Math.floor((y + 4.5) * unit), 1, 1).data[0] < 128),
        );
      }, modules.length);
      expect(drawnModules).toEqual(modules);
      await page.mouse.move(0, 0);
      await expect(chat.getByRole("button", { name: "Give it to someone else" })).toBeHidden({ timeout: 10_000 });
      // The strip is masked: the test server's port is new each run.
      await expect(chat).toHaveScreenshot("widget-chat-buttons-2x.png", { maxDiffPixels: 0, threshold: 0, mask: [chat.locator(".agent-hub-chat-status")] });

      // The × unpins it, and it stays unpinned when the chat opens again.
      await pinned.getByRole("button", { name: "Unpin the phone link" }).click();
      await expect(pinned).toBeHidden();
      expect(JSON.parse(readFileSync(join(chatsFolderOf(record), "boxcutter.pinned.json"), "utf8"))).toEqual({ link, hidden: true });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true }).click();
      await expect(log.locator("li").last()).toContainText(link);
      await expect(pinned).toBeHidden();

      // Step 60e: Simplify / Elaborate sit only under the latest finished reply, and ask whoever gave it.
      await expect(log.locator(".agent-hub-chat-chips")).toHaveCount(1);
      await expect(log.locator("li").nth(1).getByRole("button", { name: /^Simplify/ })).toHaveCount(0);
      await log.locator("li").last().getByRole("button", { name: /^Simplify/ }).click();
      await expect(log.locator("li").nth(-2)).toHaveText("YouHexx, say that again, simpler.");
      await expect(log.locator("li").last()).toHaveText("Hexx · builderYou said: Hexx, say that again, simpler.SimplifyElaborateTeach me");
      await expect(log.locator(".agent-hub-chat-chips")).toHaveCount(1);

      // A reply's **bold**, `code` and "- " bullets show as such; anything else, tags included, stays text.
      await chat.getByRole("textbox").fill("check\n- **one**\n- `two` <i>raw</i>");
      await chat.getByRole("button", { name: "Send" }).click();
      const reply = log.locator("li").last();
      await expect(reply.locator(".agent-hub-chat-bullet")).toHaveText(["one", "two <i>raw</i>"]);
      await expect(reply.locator("strong")).toHaveText("one");
      await expect(reply.locator("code")).toHaveText("two");
      await expect(reply.locator("i")).toHaveCount(0);
      await expect(reply).not.toContainText("**");
    } finally {
      server.stop();
    }
  });

  test("Parallel asks once with Cancel focused, then runs /parallel with the strip counting the crew at work, and Stop ends it", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    const projects = testInfo.outputPath("projects");
    boxcutterWithLongNextStep(record, projects);
    const boxcutter = join(projects, "boxcutter");
    const crewFile = testInfo.outputPath("crew.json");
    const working = (id: string, cwd: string) => ({ id, who: "hexx", project: "boxcutter", cwd, started: 1765000000, ended: null, status: "working" });
    writeFileSync(crewFile, JSON.stringify({ updated: 1765000000, open: { a: working("a", boxcutter), b: working("b", join(boxcutter, ".claude", "worktrees", "agent-b")) }, agents: {} }));
    const chatEnvironment = { ...fakeClaudeIn(testInfo.outputPath("chat")), [CREW_FILE_VARIABLE]: crewFile };
    await openHarness(page, { wallpaper: true, record, chatEnvironment });
    await page.setViewportSize(ROOMY_SCREEN);
    await showRefresh(page, await widgetRefresh(record));
    await village(page).click();
    await page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true }).click();
    const chat = page.getByRole("dialog", { name: "Chat with the boxcutter crew" });
    const log = chat.getByRole("log");
    const status = chat.locator(".agent-hub-chat-status");
    await expect(status).toHaveAttribute("title", "Step 2 · 1 changed · not pushed yet · no server");

    // The plan's 2 steps not done yet, as the plan brief counts them.
    const words = "Run parallel on boxcutter? Builds every step left, pushes each wave. 2 steps left.";
    const confirm = chat.getByRole("alertdialog", { name: words });
    const parallel = chat.getByRole("button", { name: "Parallel", exact: true });
    // Step 65: a click does nothing; only a held press (800ms, filling ember) asks.
    await parallel.click();
    await page.waitForTimeout(1000);
    await expect(confirm).toBeHidden();
    const hold = async (ms: number) => {
      const spot = await parallel.boundingBox();
      if (!spot) throw new Error("Parallel isn't on screen.");
      await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(ms);
      await page.mouse.up();
    };
    await hold(300);
    await expect(parallel).not.toHaveAttribute("data-holding", "yes");
    await page.waitForTimeout(700);
    await expect(confirm).toBeHidden();
    await hold(1000);
    await expect(confirm).toBeVisible();
    await expect(confirm.locator(".agent-hub-chat-preview").first()).toHaveText("2");
    await expect(confirm.getByRole("button")).toHaveText(["Run", "Cancel"]);
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(confirm).toBeHidden();
    await expect(parallel).toBeFocused();
    await expect(log.locator("li")).toHaveCount(0);

    // Held from the keyboard too; letting go of Space on the focused Cancel doesn't press it.
    await page.keyboard.down(" ");
    await page.waitForTimeout(1000);
    await expect(confirm).toBeVisible();
    await page.keyboard.up(" ");
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Run" }).click();
    await expect(confirm).toBeHidden();
    await expect(log.locator("li")).toHaveText(["YouParallel", "Crew · parallelThinking"]);
    await expect(status).toHaveAttribute("title", "parallel · 2 working");
    await expect(status.locator("[data-tone]")).toHaveText(["2 agents working"]);
    await expect(parallel).toHaveAttribute("aria-disabled", "true");
    await parallel.click({ force: true });
    await expect(confirm).toBeHidden();

    await chat.getByRole("button", { name: "Stop the reply" }).click();
    await expect(chat.getByRole("status")).toHaveText(STOPPED_WORDS);
    await expect(status).toHaveAttribute("title", "Step 2 · 1 changed · not pushed yet · no server");
    await expect(log.locator("li").first()).toHaveText("YouParallel");

    // A stopped Parallel run's end card runs Parallel again, through the same confirm.
    const again = chat.locator(".agent-hub-chat-end").getByRole("button", { name: "Run Parallel again" });
    await again.click();
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(confirm).toBeHidden();
  });

  test("a send shows who got it for a moment, and \"send to…\" gives the same words to someone else", async ({ page }, testInfo) => {
    const { chat } = await openBoxcutterChat(page, testInfo);
    const log = chat.getByRole("log");
    await chat.getByRole("textbox").fill("is this plan any good");
    await chat.getByRole("button", { name: "Send" }).click();
    const routed = chat.locator(".agent-hub-chat-routed");
    await expect(routed).toHaveAttribute("aria-label", "Sent to Jig");
    await expect(routed).toBeVisible();
    await chat.getByRole("button", { name: "Give it to someone else" }).click();
    const picker = chat.getByRole("group", { name: "Send to" });
    await expect(picker.getByRole("button", { name: "Jig" })).toHaveCount(0);
    await picker.getByRole("button", { name: "Mello" }).click();
    await expect(log.locator("li").nth(-2)).toHaveText("YouMello, is this plan any good");
    await expect(log.locator("li").last()).toHaveText("Mello · reviewerYou said: Mello, is this plan any goodSimplifyElaborateTeach me");
    await expect(routed).toHaveAttribute("aria-label", "Sent to Mello");
    await expect(routed).toBeHidden({ timeout: 10_000 });
  });

  test("Enter sends, the reply above keeps its bubble as the next turn comes, and Make space clears the screen", async ({ page }, testInfo) => {
    const { chat } = await openBoxcutterChat(page, testInfo);
    const log = chat.getByRole("log");
    await chat.getByRole("textbox").fill("is this plan any good");
    await chat.getByRole("textbox").press("Enter");
    await expect(log.locator("li").last()).toHaveText("Jig · skepticYou said: is this plan any goodSimplifyElaborateTeach me");
    // Rebuilding every bubble on each update made the one above flicker: the same element must stay.
    await log.locator("li").last().evaluate((item) => item.setAttribute("data-marked", "kept"));
    await chat.getByRole("textbox").fill("mello, review it");
    await chat.getByRole("textbox").press("Enter");
    await expect(log.locator("li").last()).toContainText("Mello");
    await expect(log.locator('li[data-marked="kept"]')).toHaveAttribute("data-age", "older");
    await expect(log.locator('li[data-marked="kept"] .agent-hub-chat-chips')).toHaveCount(0);

    await chat.getByRole("button", { name: /^Make space/ }).click();
    await expect(log.locator(".agent-hub-chat-space")).toHaveCount(1);
    const [view, last] = await Promise.all([log.boundingBox(), log.locator("li:not(.agent-hub-chat-space)").last().boundingBox()]);
    expect(last!.y + last!.height).toBeLessThanOrEqual(view!.y + 18);
    await chat.getByRole("button", { name: /^Make space/ }).click();
    await expect(log.locator(".agent-hub-chat-space")).toHaveCount(1);
  });

  // Step 43: the close look used to crop the picture, cutting off boxcutter and the signs.
  test("the close look shows every house and sign whole, at any window size, and a house still opens its chat", async ({ page }, testInfo) => {
    await openHarness(page, { wallpaper: true });
    await showRefresh(page, await widgetRefresh(recordIn(testInfo.outputPath("record"))));
    await village(page).click();
    await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "yes");

    for (const size of [{ width: 760, height: 470 }, { width: 1280, height: 800 }, { width: 520, height: 340 }]) {
      await page.setViewportSize(size);
      // Polled: the island is laid out again on the window's resize event, a moment after the new size.
      await expect.poll(() => wholeVillageFits(page, size)).toBe(true);
    }

    await page.setViewportSize({ width: 760, height: 470 });
    await page.screenshot({ path: testInfo.outputPath("zoomed-widget.png") });
    await page.getByRole("button", { name: "Talk to boxcutter's crew", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Chat with the boxcutter crew" })).toBeVisible();
  });
});

// Step 49: the owner picks the houses from the widget.
test.describe("moving houses in the widget", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", viewport: { width: 760, height: 470 } });

  async function rightClickHouse(page: Page, project: string): Promise<void> {
    const house = villageHouses.find((placed) => placed.project === project);
    const picture = await village(page).boundingBox();
    if (!house || !picture) throw new Error(`The widget shows no ${project} house`);
    const middle = { x: house.clickBounds.x + house.clickBounds.width / 2, y: house.clickBounds.y + house.clickBounds.height / 2 };
    await page.mouse.click(picture.x + (middle.x / SCREEN_WIDTH) * picture.width, picture.y + (middle.y / SCREEN_HEIGHT) * picture.height, {
      button: "right",
    });
  }

  test("the \"+\" moves a project folder in, a right-click moves a house out, and a refresh keeps the street", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openHarness(page, { wallpaper: true, record });
    await showRefresh(page, await widgetRefresh(record));
    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "fresh");
    await expect(village(page)).not.toHaveAttribute("aria-label", /kite-shop/);

    await page.getByRole("button", { name: "Move a project into the empty lot" }).click();
    const list = page.locator(".agent-hub-street-box");
    await expect(list).toContainText("MOVE IN");
    // The invented projects folder: boxcutter is on the street already, so it isn't offered.
    await expect(list.getByRole("button", { name: "Move boxcutter in" })).toHaveCount(0);
    await list.getByRole("button", { name: "Move kite-shop in" }).click();
    await expect(list).toBeHidden();
    await expect(village(page)).toHaveAttribute("aria-label", /year-2029: [^.]+\. kite-shop: /);
    await page.getByRole("button", { name: "Move a project into the empty lot" }).click();
    await list.getByRole("button", { name: "Move bakery-orders in" }).click();
    await expect(list).toBeHidden();
    await expect(village(page)).toHaveAttribute("aria-label", /kite-shop: [^.]+\. bakery-orders: /);
    // Six houses fill the street: no lot is for sale, so there is no "+".
    await expect(page.getByRole("button", { name: "Move a project into the empty lot" })).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("moved-in.png") });

    // Step 56: a right-click asks first, with Keep ready for Enter.
    await rightClickHouse(page, "demo-day");
    await expect(list).toContainText("Move demo-day out?");
    await expect(list.getByRole("button", { name: "Keep demo-day" })).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("move-out-asks.png") });
    await page.keyboard.press("Enter");
    await expect(list).toBeHidden();
    await expect(village(page)).toHaveAttribute("aria-label", /demo-day/);
    await rightClickHouse(page, "demo-day");
    await list.getByRole("button", { name: "Move demo-day out" }).click();
    await expect(list).toBeHidden();
    await expect(village(page)).not.toHaveAttribute("aria-label", /demo-day/);
    await expect(page.getByRole("button", { name: "Move a project into the empty lot" })).toBeVisible();

    // A fresh refresh, as after a restart, reads the same street from the hub's state file.
    await showRefresh(page, await widgetRefresh(record));
    await expect(village(page)).toHaveAttribute("aria-label", /year-2029: [^.]+\. kite-shop: /);
    await expect(village(page)).not.toHaveAttribute("aria-label", /demo-day/);

    await rightClickHouse(page, "boxcutter");
    await expect(list).toContainText("Move boxcutter out?");
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
  });
});
