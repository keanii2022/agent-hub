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

// The Face ID lock only runs on the hub's served name, so the hub's lock answers are stood in for here,
// and Face ID itself by a fake navigator.credentials. What's real is the door page and lock.js.
test.describe("a locked phone", () => {
  test.use({ ...iPhone15 });

  test("the door shows Unlock, Face ID opens it, and the phone lands on the stage", async ({ page }) => {
    await page.goto(hub.pairLink);
    await page.waitForURL(`**${PAGE}`);
    let unlocked = false;
    await page.route("**/api/lock/state", (route) => route.fulfill({ json: { on: true, unlocked, canSetUp: false } }));
    await page.route("**/api/lock/unlock-options", (route) => route.fulfill({ json: { challenge: "AAAA", rpId: "127.0.0.1", allowCredentials: [] } }));
    await page.route("**/api/lock/unlock", (route) => {
      unlocked = true;
      return route.fulfill({ json: { unlocked: true } });
    });
    await page.addInitScript(() => {
      const bytes = () => new Uint8Array([1, 2, 3]).buffer;
      Object.defineProperty(navigator, "credentials", {
        value: {
          get: async () => ({ id: "AQID", rawId: bytes(), type: "public-key", response: { clientDataJSON: bytes(), authenticatorData: bytes(), signature: bytes(), userHandle: null }, getClientExtensionResults: () => ({}) }),
        },
      });
    });
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    await page.goto(`${hub.origin}/pair`);
    await expect(page.locator("#lock")).toBeVisible();
    // Where the phone allows Face ID without a tap it opens on its own; otherwise Unlock does it.
    if (!unlocked) await page.locator("#lock-go").click({ timeout: 5_000 }).catch(() => {});
    await page.waitForURL(`**${PAGE}`);
    expect(unlocked).toBe(true);
    expect(problems).toEqual([]);
  });
});
