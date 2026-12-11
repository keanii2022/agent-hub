import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { HUB_DATABASE_PATH_VARIABLE, HUB_FROZEN_AT_VARIABLE } from "../lib/hub";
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
import { DENIED_WORDS, STOPPED_WORDS } from "../scripts/hub/talk-to-house";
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
    // Never the owner's own crew file: its runs would make a house real and land in the pictures.
    [CREW_FILE_VARIABLE]: "",
    // Nor the owner's own plans: the whiteboards read the invented ones.
    [HUB_PLANS_FOLDER_VARIABLE]: SCRIPTED_PLANS_FOLDER,
    // Nor the owner's own projects: the "+" offers the invented project folders.
    [HUB_PROJECTS_FOLDERS_VARIABLE]: SCRIPTED_PLANS_FOLDER,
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
};

async function openHarness(page: Page, { wallpaper, record, onRun, onDecide, chatEnvironment, onFullView, onRestart }: HarnessOptions): Promise<void> {
  const restartCommand = widgetRestartCommand(REPO, dirname(process.execPath));
  const chatCommand = widgetChatCommand(REPO, dirname(process.execPath));
  const runButtonCommand = widgetRunCommand(REPO, dirname(process.execPath));
  const decideCommand = widgetDecideCommand(REPO, dirname(process.execPath));
  await page.exposeFunction("runCommand", (command: string) => {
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
    { decideCommand, runButtonCommand, housesCommand: widgetHousesCommand(REPO, dirname(process.execPath)), chatCommand, restartCommand },
  );
  await page.route(`${HARNESS}**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ body: harnessPage(wallpaper), contentType: "text/html" });
    if ([`${LIB}float.js`, `${LIB}ask.js`, `${LIB}run.js`, `${LIB}place.js`, `${LIB}ledger.js`, `${LIB}street.js`, `${LIB}chat.js`].includes(path)) {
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
  const panel = await page.locator(".agent-hub-chat").boundingBox();
  const island = await page.locator(".agent-hub-island").boundingBox();
  const screen = page.viewportSize();
  if (!panel || !island || !screen) return false;
  const apart = panel.x >= island.x + island.width || panel.x + panel.width <= island.x;
  const onScreen = panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= screen.width && panel.y + panel.height <= screen.height;
  return apart && onScreen && Math.abs(panel.height - island.height) <= 1 && Math.abs(panel.y - island.y) <= 1;
}

async function wholeVillageFits(page: Page, size: { width: number; height: number }): Promise<boolean> {
  const picture = await village(page).boundingBox();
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
    return { PATH: `${bin}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: claudeHome };
  }

  const LONG_NEXT_STEP = "3. Tape gun — fix the jam by checking the real roll width before every single cut";

  /** Moves boxcutter, on the test's own street, into a copy of its invented plan whose next step has a long name. */
  function boxcutterWithLongNextStep(record: string, folder: string): void {
    const boxcutter = join(folder, "boxcutter");
    mkdirSync(boxcutter, { recursive: true });
    const plan = readFileSync(join(REPO, SCRIPTED_PLANS_FOLDER, "boxcutter", "PLAN.md"), "utf8");
    writeFileSync(join(boxcutter, "PLAN.md"), plan.replace("### 3. Tape gun", `### ${LONG_NEXT_STEP}`));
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
    // The invented plan in e2e/plans, its next step's name made long: shown whole, never cut with "…".
    await expect(chat.locator(".agent-hub-chat-plan p")).toHaveText(["1 of 3 steps done", "Now: 2. Parcel labels", `Next: ${LONG_NEXT_STEP}`]);
    const field = chat.getByRole("textbox", { name: "Message to the boxcutter crew" });
    await expect(field).toBeFocused();
    // Never a password field: Secure Event Input would mute the owner's key sounds.
    expect(await field.evaluate((element) => element.tagName)).toBe("TEXTAREA");
    await expect(field).not.toHaveAttribute("type", "password");

    // Docked beside the island, outside it, so the whole village stays in view.
    await expect(chat).toHaveAttribute("data-docked", "beside");
    await expect.poll(() => chatSitsBesideIsland(page)).toBe(true);
    // The plan lines wrap instead of being cut off.
    for (const line of await chat.locator(".agent-hub-chat-plan p").all()) {
      expect(await line.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    const nextLine = await chat.locator(".agent-hub-chat-plan p").last().boundingBox();
    expect(nextLine?.height).toBeGreaterThan(30);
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
      "Mello · reviewerYou said: mello, review it",
    ];
    await expect(conversation.locator("li")).toHaveText(said);
    await expect(chat).toHaveScreenshot("widget-chat-2x.png", { maxDiffPixels: 0, threshold: 0 });
    await page.screenshot({ path: join(REPO, "docs", "screenshots", "widget-chat.png") });

    await page.keyboard.press("Escape");
    await expect(chat).toBeHidden();
    await expect(house).toBeFocused();
    await expect(page.locator(".agent-hub-place")).toHaveAttribute("data-zoomed", "yes");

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

  async function openBoxcutterChat(page: Page, testInfo: TestInfo) {
    const record = recordIn(testInfo.outputPath("record"));
    boxcutterWithLongNextStep(record, testInfo.outputPath("projects"));
    await openHarness(page, { wallpaper: true, record, chatEnvironment: fakeClaudeIn(testInfo.outputPath("chat")) });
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

  test("a request that needs a yes shows who wants what, with Allow and Deny only the owner clicks", async ({ page }, testInfo) => {
    const { chat } = await openBoxcutterChat(page, testInfo);
    const field = chat.getByRole("textbox");
    await field.fill("read the plan");
    await field.press("Enter");
    const request = chat.getByRole("group", { name: "Jig wants to read PLAN.md" });
    await expect(request).toBeVisible();
    await expect(request).toContainText("Jig wants to read PLAN.md");
    await expect(chat.getByRole("status")).toHaveText("Jig is waiting for you.");
    await request.getByRole("button", { name: "Allow" }).click();
    await expect(chat.getByRole("log").locator("li").last()).toHaveText("Jig · skepticI read PLAN.md.");
    await expect(request).toBeHidden();
    await expect(chat.getByRole("status")).toHaveText("");

    await field.fill("read the plan again");
    await field.press("Enter");
    await expect(request).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(chat).toHaveScreenshot("widget-chat-approval-2x.png", { maxDiffPixels: 0, threshold: 0 });
    await request.getByRole("button", { name: "Deny" }).click();
    await expect(chat.getByRole("log").locator("li").last()).toHaveText(`Jig · skepticI couldn't read PLAN.md: ${OWNER_SAID_NO_WORDS}`);
    await expect(chat.getByRole("status")).toHaveText(DENIED_WORDS);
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
