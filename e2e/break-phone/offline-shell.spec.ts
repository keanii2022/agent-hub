import { expect, test } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "./boot";

test.use(iPhone15);

let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["h-one", "h-two"]);
});
test.afterAll(async () => hub?.close());

test("opened with the Mac asleep, the app shows the grey street it last saw and a calm line, then comes back by itself", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The worker serves the page from the next load on, and keeps its files as they pass.
  await page.reload();
  await expect(page.locator(".house").first()).toBeVisible();
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  const houses = await page.locator(".house").count();

  await hub.stop();
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-offline", "yes", { timeout: 15_000 });
  await expect(page.locator(".house")).toHaveCount(houses);
  expect(await page.locator(".house").first().evaluate((card) => getComputedStyle(card).filter)).toContain("grayscale");
  await expect(page.locator("#road")).toHaveText("The street as it last was.");
  await expect(page.locator("#home-said")).toHaveText(/^Mac not answering since .*, maybe asleep\.$/, { timeout: 15_000 });

  await hub.restart();
  await expect(page.locator("body")).not.toHaveAttribute("data-offline", /./, { timeout: 15_000 });
  await expect(page.locator("#road")).not.toHaveText("The street as it last was.");
});
