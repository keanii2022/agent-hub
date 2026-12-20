import { expect, test } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";

// Step 159: the stage is the only hub. "/", the pair link and every old page's address land on it,
// and nothing on it links anywhere else.

const PAGE = "/phone/versions/stage/index.html";
const OLD_PAGES = ["/", "/phone/index.html", "/phone/versions/index.html", "/phone/versions/home/index.html", "/phone/versions/party/index.html", "/phone/versions/wild/index.html", "/phone/versions/world/index.html"];
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

test.describe("the only hub", () => {
  test.use({ ...iPhone15 });

  test("unpaired, / lands on the stage and its gate leads to the pair door, never the old hub", async ({ page }) => {
    await page.goto(`${hub.origin}/`);
    await expect(page).toHaveURL(`${hub.origin}${PAGE}`);
    await expect(page.locator("#gate")).toBeVisible();
    const go = page.locator("#gate-go");
    await expect(go).toHaveText("Pair this phone");
    await expect(go).toHaveAttribute("href", "/pair");
    await go.click();
    await expect(page.getByRole("heading", { name: "Pair this phone" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Pair code" })).toBeVisible();
  });

  test("the pair link pairs, drops the token, and lands on the stage; old addresses do too", async ({ page }) => {
    await page.goto(hub.pairLink);
    await page.waitForURL(`**${PAGE}`);
    expect(page.url()).not.toContain(hub.pairLink.split("#")[1]);
    await expect(page.locator("#gate")).toBeHidden();
    for (const old of OLD_PAGES) {
      await page.goto(`${hub.origin}${old}`);
      await expect(page, old).toHaveURL(`${hub.origin}${PAGE}`);
    }
    await page.goto(`${hub.origin}/?open=boxcutter`);
    await expect(page).toHaveURL(`${hub.origin}${PAGE}?open=boxcutter`);
  });

  test("the stage has no Old hub link and no link that leaves it", async ({ page }) => {
    await page.goto(hub.pairLink);
    await page.waitForURL(`**${PAGE}`);
    await expect(page.locator(".label").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Old hub" })).toHaveCount(0);
    const offStage = await page.locator("a[href]").evaluateAll((links, stage) => links.map((link) => (link as HTMLAnchorElement).href).filter((href) => new URL(href).pathname !== stage && new URL(href).pathname !== "/pair"), PAGE);
    expect(offStage).toEqual([]);
  });
});
