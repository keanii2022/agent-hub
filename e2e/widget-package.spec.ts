import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { APPROVAL_DESK_DATABASE_VARIABLE, HUB_DATABASE_PATH_VARIABLE, HUB_FROZEN_AT_VARIABLE } from "../lib/demo";
import { NO_DOOR_NOTE, notRecordedWords } from "../lib/decisions/words";
import { CREW_FEED_NAME } from "../lib/feed/translators/build-board-crew";
import { openHubStore } from "../lib/store";
import { WIDGET_PACKAGE_FOLDER, buildWidgetPackage } from "../scripts/widget-build/package";
import { CREW_FILE_VARIABLE, houses, type WakeableHouseEntry } from "../config/houses";
import { carryingLauncher, runStatus, startRun } from "../scripts/hub/run-house";
import { runCommandFor } from "../widget/run.js";
import { WIDGET_FOLDER_NAME, widgetCommand, widgetDecideCommand, widgetRunCommand } from "../widget/install";
import { HUB_PLANS_FOLDER_VARIABLE } from "../lib/village/clipboard";
import { FROZEN_HUB_MOMENT, expectTheFrozenVillage } from "./frozen-hub";
import { SCRIPTED_PLANS_FOLDER } from "./scripted-plans";
import { RULE_CODE, wordsOnScreen } from "./plain-words";

// The same paused moment as the plaza's own screenshot test.
const FIXED_TIME_MS = 4200;
const PIXEL_SCALE = 2;
// The browser asks for the package here and the test hands it the built files,
// so the page loads it the way a widget would: plain modules, nothing else.
const PACKAGE_ADDRESS = "/widget-package/";

test.beforeAll(async () => {
  await buildWidgetPackage();
});

test("the widget package draws the frozen plaza exactly as the web page does", async ({ page }) => {
  await page.route(`**${PACKAGE_ADDRESS}**`, (route) => {
    const file = new URL(route.request().url()).pathname.slice(PACKAGE_ADDRESS.length);
    return route.fulfill({ path: join(WIDGET_PACKAGE_FOLDER, file), contentType: "text/javascript" });
  });
  await page.goto(`/?time=${FIXED_TIME_MS}&scale=${PIXEL_SCALE}`);
  const webCanvas = page.getByRole("img", { name: /plaza at dusk/i });
  await expect(webCanvas).toHaveAttribute("data-pixel-scale", String(PIXEL_SCALE));
  await expectTheFrozenVillage(webCanvas);

  const comparison = await webCanvas.evaluate(
    async (web: HTMLCanvasElement, { entry, timeMs, pixelScale }) => {
      const village = await import(entry);
      const news = await village.askForVillageState();
      const widgetCanvas = document.createElement("canvas");
      document.body.append(widgetCanvas);

      // Put together the way the plaza screen does it, with nothing focused.
      let delivery = village.delivery.deliveryStartingAt(timeMs);
      const screen = village.engine.startScreen(widgetCanvas, {
        clock: village.engine.createClock({ startAtMs: timeMs, paused: true }),
        pixelScale,
        draw: (surface: unknown, frameTimeMs: number) => {
          delivery = village.delivery.deliveryFollowing(delivery, frameTimeMs, news);
          const scene = village.delivery.deliverySceneOf(delivery);
          village.houses.drawVillage(
            surface,
            village.plaza.plazaStateAt(frameTimeMs, {
              computerHasFocus: false,
              ownerIsBeingTapped: scene.ownerIsBeingTapped,
            }),
            village.houses.villageHouses,
            village.villageState.statusOfVillage(news, (project: string) =>
              village.delivery.agentsAwayFrom(delivery, project),
            ),
            [
              ...village.delivery.deliveryDrawables(scene),
              village.clipboardOnTheDesk,
              ...village.asks.askerDrawables(
                village.asks
                  .askersInVillage(news)
                  .filter(
                    (asker: { project: string; agent: string }) =>
                      !village.delivery.agentsAwayFrom(delivery, asker.project).includes(asker.agent),
                  ),
                frameTimeMs,
              ),
            ],
          );
          village.delivery.drawDeliveryAir(surface, scene);
        },
      });
      screen.stop();

      const picture = (canvas: HTMLCanvasElement): Uint8ClampedArray => {
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not read the canvas");
        return context.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const webPixels = picture(web);
      const widgetPixels = picture(widgetCanvas);
      let differentBytes = 0;
      for (let index = 0; index < webPixels.length; index++) {
        if (webPixels[index] !== widgetPixels[index]) differentBytes++;
      }
      return {
        asOf: typeof news === "string" ? news : news.asOf,
        webSize: [web.width, web.height],
        widgetSize: [widgetCanvas.width, widgetCanvas.height],
        differentBytes,
      };
    },
    { entry: `${PACKAGE_ADDRESS}index.js`, timeMs: FIXED_TIME_MS, pixelScale: PIXEL_SCALE },
  );

  expect(comparison.asOf).toBe(FROZEN_HUB_MOMENT);
  expect(comparison.widgetSize).toEqual(comparison.webSize);
  expect(comparison.differentBytes).toBe(0);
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

function environmentFor(databasePath: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    [HUB_DATABASE_PATH_VARIABLE]: databasePath,
    [HUB_FROZEN_AT_VARIABLE]: FROZEN_HUB_MOMENT,
    // Never the owner's own crew file: its runs would make a house real and land in the pictures.
    [CREW_FILE_VARIABLE]: "",
    // Nor the owner's own plans: the whiteboards read the invented ones.
    [HUB_PLANS_FOLDER_VARIABLE]: SCRIPTED_PLANS_FOLDER,
  };
  delete environment[APPROVAL_DESK_DATABASE_VARIABLE];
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
  const door = { run: (command) => window.runCommand(command), decideCommand: window.decideCommand, runCommand: window.runButtonCommand };
  window.refresh = (result) => float.showFloatingVillage(host, village, result, door);
  window.refresh({ output: "" });
</script></body></html>`;
}

/** Like Übersicht's run(): resolves with what the command printed, and fails when it fails. */
async function runAgainst(databasePath: string, command: string): Promise<string> {
  const { stdout } = await run("/bin/sh", ["-c", command], { env: environmentFor(databasePath) });
  return stdout;
}

type HarnessOptions = { wallpaper: boolean; record?: string; onRun?: (command: string) => string };

async function openHarness(page: Page, { wallpaper, record, onRun }: HarnessOptions): Promise<void> {
  const runButtonCommand = widgetRunCommand(REPO, dirname(process.execPath));
  await page.exposeFunction("runCommand", (command: string) => {
    if (record === undefined) throw new Error("This test runs no commands from the widget.");
    if (command.startsWith(`${runButtonCommand} `)) {
      if (onRun === undefined) throw new Error("This test presses no run button.");
      return onRun(command);
    }
    return runAgainst(record, command);
  });
  await page.addInitScript(
    (commands) => Object.assign(window, commands),
    { decideCommand: widgetDecideCommand(REPO, dirname(process.execPath)), runButtonCommand },
  );
  await page.route(`${HARNESS}**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ body: harnessPage(wallpaper), contentType: "text/html" });
    if ([`${LIB}float.js`, `${LIB}desk.js`, `${LIB}run.js`, `${LIB}place.js`, `${LIB}ledger.js`].includes(path)) {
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

function recordIn(folder: string): string {
  mkdirSync(folder, { recursive: true });
  return join(folder, "hub.sqlite");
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

  test("the ledger docks under the village: one row per project, in the village's pixels", async ({ page }, testInfo) => {
    await openHarness(page, { wallpaper: true });
    const ledger = page.locator(".agent-hub-ledger");
    await expect(ledger).toBeHidden();
    await showRefresh(page, await widgetRefresh(recordIn(testInfo.outputPath("record"))));

    await expect(ledger).toBeVisible();
    await expect(ledger).toHaveAttribute("aria-label", /kite-shop: \d+ of \d+ steps/);
    await expect(ledger).toHaveAttribute("aria-label", /scrambled-notes: no plan/);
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
        demo: true,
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
        demo: true,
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

// The desk inside the widget (step 22). Every decision runs the real
// `npm run hub:decide` in a shell, against the test's own record.
test.describe("the desk in the widget", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", viewport: { width: 760, height: 470 } });
  // A held record makes the hub wait for it before it gives up.
  test.setTimeout(60_000);

  const TOBIAS = /Tobias's missing standing desk/;
  const POSTER = /spring market poster/;

  async function openWidgetOn(page: Page, record: string): Promise<void> {
    await openHarness(page, { wallpaper: true, record });
    await showRefresh(page, await widgetRefresh(record));
    await expect(page.locator(".agent-hub-island")).toHaveAttribute("data-news", "fresh");
  }

  function desk(page: Page) {
    return page.getByRole("region", { name: "Your desk" });
  }

  function card(page: Page, what: RegExp) {
    return desk(page).locator("article", { has: page.getByRole("heading", { name: what }) });
  }

  function whatTheDeskSaid(page: Page) {
    return desk(page).locator("[data-desk-said]");
  }

  function decisionsOnRecord(record: string) {
    const store = openHubStore(record);
    try {
      return store.readDecisions();
    } finally {
      store.close();
    }
  }

  type AgentNow = { name: string; isWorking: boolean; latest: { request: string; status: string } | null };
  type VillageJson = {
    projects: {
      project: string;
      agents: AgentNow[];
      waiting: { line: { id: string; request: string; what: string } }[];
      ready: { line: { id: string } }[];
    }[];
  };

  async function villageJson(record: string): Promise<VillageJson> {
    return JSON.parse((await widgetRefresh(record)).output) as VillageJson;
  }

  test("the paperwork and the computer both open the desk: everything waiting, urgent first, demo marked", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openWidgetOn(page, record);
    await expect(desk(page)).toBeHidden();

    await page.getByRole("button", { name: "The paperwork on the desk" }).click();
    await expect(desk(page)).toBeVisible();
    await expect(desk(page).getByRole("heading", { name: "Your desk", level: 1 })).toBeFocused();
    await expect(desk(page).getByRole("heading", { name: /Waiting for you \(8\)/ })).toBeVisible();
    await expect(desk(page)).toContainText("Urgent first. Then what needs your answer, then what is ready to read.");
    await expect(desk(page)).toContainText("DEMO marks a scripted example. It is not real activity.");

    const cards = desk(page).locator("article");
    await expect(cards).toHaveCount(8);
    await expect(cards.first()).toContainText("URGENT");
    await expect(cards.first()).toContainText("Pilar's €410 flower refund");
    await expect(cards.nth(1)).not.toContainText("URGENT");
    for (const each of await cards.all()) await expect(each).toContainText("DEMO");
    await expect(card(page, TOBIAS).getByRole("button")).toHaveText(["Approve", "Reject"]);
    await expect(card(page, /welcome letter/).getByRole("button")).toHaveCount(0);

    // H12: plain words only, and no line id standing alone.
    const lineIds = (await villageJson(record)).projects.flatMap((project) => [...project.waiting, ...project.ready].map((item) => item.line.id));
    for (const piece of await wordsOnScreen(page)) {
      expect(piece).not.toMatch(RULE_CODE);
      for (const id of lineIds) expect(piece).not.toMatch(new RegExp(`(?<![\\w-])${id}(?![\\w-])`));
    }

    await page.keyboard.press("Escape");
    await expect(desk(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "The paperwork on the desk" })).toBeFocused();
    await page.getByRole("button", { name: "The computer on the desk" }).click();
    await expect(desk(page)).toBeVisible();
    await desk(page).getByRole("button", { name: "Back to the village" }).click();
    await expect(desk(page)).toBeHidden();
  });

  test("a Main Street project with no door shows that it can't be answered here, with no buttons", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    const store = openHubStore(record);
    try {
      const added = store.addLine({
        project: "notes-app",
        agent: "big-bro",
        request: "NOTES-1",
        step: "ask",
        what: "Which notebook should the new notes go in",
        id: "widget-no-door",
        demo: false,
        status: "needs_human",
        choices: [{ id: "approve", label: "Approve" }],
        details: { from: CREW_FEED_NAME },
        when: new Date(Date.parse(FROZEN_HUB_MOMENT) - 60_000).toISOString().replace(/\.000Z$/, "Z"),
      });
      expect(added.ok).toBe(true);
    } finally {
      store.close();
    }
    await openWidgetOn(page, record);

    await page.getByRole("button", { name: "The paperwork on the desk" }).click();
    const noDoor = card(page, /Which notebook/);
    await expect(noDoor).toContainText(NO_DOOR_NOTE);
    await expect(noDoor.getByRole("button")).toHaveCount(0);
    await expect(card(page, TOBIAS).getByRole("button")).toHaveText(["Approve", "Reject"]);
  });

  test("approving in the widget sends the house back to work within one refresh", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openWidgetOn(page, record);
    const before = (await villageJson(record)).projects.find((project) => project.project === "approval-desk");
    const tobias = before?.waiting.find((item) => TOBIAS.test(item.line.what))?.line;
    if (tobias === undefined) throw new Error("Tobias's refund isn't waiting");
    await expect(village(page)).toHaveAttribute("aria-label", /approval-desk: [^.]*, 2 waiting for your answer\./);

    await page.getByRole("button", { name: "The computer on the desk" }).click();
    await card(page, TOBIAS).getByRole("button", { name: "Approve", exact: true }).click();
    await expect(whatTheDeskSaid(page)).toHaveText("approval-desk took your answer: Approve.");
    await expect(card(page, TOBIAS)).toContainText("approval-desk took your answer: Approve.");
    expect(decisionsOnRecord(record)).toMatchObject([{ project: "approval-desk", choice: "approve", note: null }]);

    await showRefresh(page, await widgetRefresh(record));
    await expect(card(page, TOBIAS)).toHaveCount(0);
    await expect(desk(page).getByRole("heading", { name: /Waiting for you \(7\)/ })).toBeVisible();
    await expect(village(page)).toHaveAttribute("aria-label", /approval-desk: 1 agent home, 1 working, 1 waiting for your answer\./);
    // The house's agent is back at work on the very request that was answered.
    const after = (await villageJson(record)).projects.find((project) => project.project === "approval-desk");
    expect(after?.agents).toMatchObject([{ isWorking: true, latest: { request: tobias.request, status: "working" } }]);
  });

  test("H7: reject without a note is refused, and the note is carried exactly as written", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openWidgetOn(page, record);
    await page.getByRole("button", { name: "The computer on the desk" }).click();

    await card(page, POSTER).getByRole("button", { name: "Reject", exact: true }).click();
    const note = card(page, POSTER).getByLabel("Your note saying why (needed)");
    await expect(note).toBeFocused();
    await card(page, POSTER).getByRole("button", { name: "Reject with this note" }).click();
    await expect(card(page, POSTER)).toContainText("Reject needs a note saying why. Nothing was sent.");
    await expect(note).toHaveAttribute("aria-invalid", "true");
    await note.fill("   ");
    await card(page, POSTER).getByRole("button", { name: "Reject with this note" }).click();
    await expect(card(page, POSTER)).toContainText("Reject needs a note saying why. Nothing was sent.");
    expect(decisionsOnRecord(record)).toHaveLength(0);

    // A refresh while the note is open never wipes it.
    await note.fill("Not yet");
    await showRefresh(page, await widgetRefresh(record));
    await expect(note).toHaveValue("Not yet");

    const written = `It's "too loud" — $(say no) \`now\`; try again`;
    await note.fill(written);
    await card(page, POSTER).getByRole("button", { name: "Reject with this note" }).click();
    await expect(whatTheDeskSaid(page)).toHaveText("boxcutter took your answer: Reject.");
    expect(decisionsOnRecord(record)).toMatchObject([{ project: "boxcutter", choice: "reject", note: written }]);
  });

  test("H5: a decision that can't be written is not sent", async ({ page }, testInfo) => {
    const record = recordIn(testInfo.outputPath("record"));
    await openWidgetOn(page, record);
    await page.getByRole("button", { name: "The computer on the desk" }).click();
    const approve = card(page, TOBIAS).getByRole("button", { name: "Approve", exact: true });

    // Another writer holds the record, so the command's own write fails after its wait.
    const otherWriter = new DatabaseSync(record);
    try {
      otherWriter.exec("BEGIN IMMEDIATE");
      await approve.click();
      await expect(whatTheDeskSaid(page)).toHaveText(notRecordedWords("approval-desk"), { timeout: 30_000 });
    } finally {
      if (otherWriter.isTransaction) otherWriter.exec("ROLLBACK");
      otherWriter.close();
    }

    expect(decisionsOnRecord(record)).toHaveLength(0);
    await showRefresh(page, await widgetRefresh(record));
    await expect(card(page, TOBIAS).getByRole("button", { name: "Approve", exact: true })).toBeVisible();
    await expect(desk(page).getByRole("heading", { name: /Waiting for you \(8\)/ })).toBeVisible();
  });
});

// Step 24. No real house can be woken yet, so the test gives approval-desk a
// way to wake an invented stand-in agent (tests/hub/stand-in-agent.mjs) that
// reports through the hub's MCP server. It plays the run command's part with
// that list, the way the other tests play Übersicht's run().
test.describe("the run button in the widget", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", viewport: { width: 760, height: 470 } });
  test.setTimeout(60_000);

  const HOUSE = "approval-desk";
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

// Step 26: clicking a house in the close look opens its own inside, as on the web plaza.
test.describe("inside a house in the widget", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce", viewport: { width: 760, height: 470 } });

  test("in the close look a house opens its own inside; Esc or its back plate leave the house, a second Esc the close look", async ({ page }, testInfo) => {
    await openHarness(page, { wallpaper: true });
    await showRefresh(page, await widgetRefresh(recordIn(testInfo.outputPath("record"))));
    const place = page.locator(".agent-hub-place");
    const approvalDeskDoor = page.getByRole("button", { name: "Open the approval-desk house", exact: true });
    await expect(approvalDeskDoor).toBeHidden();

    await village(page).click();
    await expect(place).toHaveAttribute("data-zoomed", "yes");
    await approvalDeskDoor.click();
    await expect(village(page)).toHaveAttribute("aria-label", /^Inside the approval-desk house \(demo\)\..*pipes along the wall/);
    // Step 37: the whiteboard, read from the invented plan in e2e/plans.
    await expect(village(page)).toHaveAttribute("aria-label", /The whiteboard lists what is still to do: step 3, Sorting trays \(now\); step 4/);
    // The middle of the duffel bag on the floor, in the widget's own picture.
    await expect.poll(() => widgetColourAt(page, 34, 290)).toBe("#f0875a");
    await expect(page.getByRole("button", { name: "The computer on the desk" })).toBeHidden();

    await page.keyboard.press("Escape");
    await expect(village(page)).not.toHaveAttribute("aria-label", /^Inside/);
    await expect(place).toHaveAttribute("data-zoomed", "yes");

    await page.getByRole("button", { name: "Open the boxcutter house", exact: true }).click();
    await expect(village(page)).toHaveAttribute("aria-label", /^Inside the boxcutter house \(demo\)\..*an old TV with a games console/);
    // The lit display of the boom box on the floor.
    await expect.poll(() => widgetColourAt(page, 346, 121)).toBe("#3ddcf0");
    await page.getByRole("button", { name: "Back to the plaza", exact: true }).click();
    await expect(village(page)).not.toHaveAttribute("aria-label", /^Inside/);

    await page.keyboard.press("Escape");
    await expect(place).toHaveAttribute("data-zoomed", "no");
    await expect(approvalDeskDoor).toBeHidden();
  });

  // Step 43: the close look used to crop the picture, cutting off boxcutter and the signs.
  test("the close look shows every house and sign whole, at any window size, and a house still opens", async ({ page }, testInfo) => {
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
    await page.getByRole("button", { name: "Open the boxcutter house", exact: true }).click();
    await expect(village(page)).toHaveAttribute("aria-label", /^Inside the boxcutter house \(demo\)\./);
  });
});
