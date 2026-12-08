import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { APPROVAL_DESK_DATABASE_VARIABLE, HUB_DATABASE_PATH_VARIABLE, HUB_FROZEN_AT_VARIABLE } from "../lib/demo";
import { openHubStore } from "../lib/store";
import { WIDGET_PACKAGE_FOLDER, buildWidgetPackage } from "../scripts/widget-build/package";
import { WIDGET_FOLDER_NAME, widgetCommand } from "../widget/install";
import { FROZEN_HUB_MOMENT, expectTheFrozenVillage } from "./frozen-hub";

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
            [...village.delivery.deliveryDrawables(scene), village.clipboardOnTheDesk],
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

/** Runs the installed widget's exact command against a record of the test's own. */
async function widgetRefresh(databasePath: string): Promise<CommandResult> {
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    [HUB_DATABASE_PATH_VARIABLE]: databasePath,
    [HUB_FROZEN_AT_VARIABLE]: FROZEN_HUB_MOMENT,
  };
  delete environment[APPROVAL_DESK_DATABASE_VARIABLE];
  try {
    const { stdout } = await run("/bin/sh", ["-c", widgetCommand(REPO, dirname(process.execPath))], { env: environment });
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
  window.refresh = (result) => float.showFloatingVillage(host, village, result);
  window.refresh({ output: "" });
</script></body></html>`;
}

async function openHarness(page: Page, { wallpaper }: { wallpaper: boolean }): Promise<void> {
  await page.route(`${HARNESS}**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ body: harnessPage(wallpaper), contentType: "text/html" });
    if (path === `${LIB}float.js`) return route.fulfill({ path: join(REPO, "widget", "float.js"), contentType: "text/javascript" });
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
  return page.locator(".agent-hub-island canvas");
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
