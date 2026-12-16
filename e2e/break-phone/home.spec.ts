import { expect, test } from "@playwright/test";
import { bootHub, iPhone15, PHONE_PROJECT, type BootedHub } from "./boot";
import { house, mockHub, readOf } from "./mocked";

// Step 61e: the street's order, the bottom bar, pairing the Home Screen
// app with a code, and house links opened while the page is already open.
test.use(iPhone15);
// The big pop-up sits over the knockers and the road bar; popup.spec covers it.
test.beforeEach(async ({ page }) => page.addInitScript(() => sessionStorage.setItem("agent-hub-popup", "off")));

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
});
test.afterAll(async () => hub?.close());

const houseNames = (page: import("@playwright/test").Page) => page.locator(".house .name").allTextContents();

test("the street keeps the street file's order, so a house never jumps plots when its light changes", async ({ page }) => {
  await mockHub(page, [house("rest-a"), house("dark-a", "dark"), house("work-a", "working"), house("need-a", "needs-you"), house("rest-b"), house("work-b", "working")]);
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(6);
  expect(await houseNames(page)).toEqual(["rest-a", "dark-a", "work-a", "need-a", "rest-b", "work-b"]);
  await expect(page.locator(".house", { hasText: "work-a" }).locator(".crew")).toHaveAttribute("title", "Hexx · on it");
  await expect(page.locator(".house", { hasText: "need-a" }).locator(".crew")).toHaveAttribute("title", "Hexx · needs you");
  await expect(page.locator(".house", { hasText: "rest-a" }).locator(".crew")).toHaveText("");
});

test("the bottom bar opens the house that needs you in one tap", async ({ page }) => {
  await mockHub(page, [house("calm"), house("needy", "needs-you")], { needy: readOf("needy", { running: true, approvals: [{ id: "r1", words: "Hexx wants to run npm test" }] }) });
  await page.goto(hub.origin);
  const road = page.locator("#road");
  await expect(road).toHaveText("needy needs you →");
  const box = await road.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(56);
  expect(box?.width).toBe(page.viewportSize()?.width);
  await road.tap();
  await expect(page.locator("#house-name")).toHaveText("needy");
  await expect(page.locator(".approval")).toBeVisible();
});

test("the bottom bar says how quiet the street is", async ({ page }) => {
  await mockHub(page, [house("calm"), house("busy-a", "working"), house("busy-b", "working")]);
  await page.goto(hub.origin);
  await expect(page.locator("#road")).toHaveText("2 crews on it.");
  await expect(page.locator("#road")).toBeDisabled();
});

test("a house link opened while the page is open opens that house, and Back returns to the street", async ({ page }) => {
  await mockHub(page, [house("first"), house("second")]);
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(2);
  await page.evaluate(() => (location.hash = "#second"));
  await expect(page.locator("#house-name")).toHaveText("second");
  await expect(page.locator("#chat")).toBeVisible();
  await page.getByRole("button", { name: "Back to the houses" }).tap();
  await expect(page.locator("#home")).toBeVisible();
  await page.evaluate(() => (location.hash = "#first"));
  await expect(page.locator("#house-name")).toHaveText("first");
  await page.evaluate(() => (location.hash = "#second"));
  await expect(page.locator("#house-name")).toHaveText("second");
});

test("the Home Screen app pairs with a one-time code from hub:phone -- pair", async ({ browser }) => {
  const standalone = async () => {
    const context = await browser.newContext(iPhone15);
    await context.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
    return context;
  };
  const app = await standalone();
  const page = await app.newPage();
  await page.goto(hub.origin);
  await expect(page.locator("#pair")).toBeVisible();
  await expect(page.locator("#pair h1")).toHaveText("Pair this phone");
  await expect(page.locator("#pair .order")).toHaveText("Pair in Safari first, then Add to Home Screen.");
  await expect(page.locator("#pair-house canvas")).toBeVisible();
  const codeField = page.getByRole("textbox", { name: "Pair code" });
  await expect(codeField).toBeVisible();

  await codeField.fill("000000");
  await page.getByRole("button", { name: "Pair", exact: true }).tap();
  await expect(page.locator("#pair-words")).toContainText("wrong, used or old");

  const code = hub.pairCode();
  await codeField.fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await page.getByRole("button", { name: "Pair", exact: true }).tap();
  await expect(page.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}: resting`) })).toBeVisible();
  await app.close();

  const second = await standalone();
  const again = await second.newPage();
  await again.goto(hub.origin);
  await again.getByRole("textbox", { name: "Pair code" }).fill(code);
  await again.getByRole("button", { name: "Pair", exact: true }).tap();
  await expect(again.locator("#pair-words")).toContainText("wrong, used or old");
  await second.close();
});

test("in Safari the pair screen offers the link or the code", async ({ page }) => {
  await page.goto(hub.origin);
  await expect(page.locator("#pair")).toBeVisible();
  await expect(page.getByText("Open the link it prints, here in Safari, or type the 6-digit code it prints:")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Pair code" })).toBeVisible();
  await expect(page.locator("#pair-command")).toHaveText("npm run hub:phone -- pair");
});
