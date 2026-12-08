import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { WIDGET_PACKAGE_FOLDER, buildWidgetPackage } from "../scripts/widget-build/package";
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
