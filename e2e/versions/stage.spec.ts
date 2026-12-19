import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";

// The 3D home (phone/versions/stage/): the project ring on a dark glass stage,
// with add and remove from the Projects sheet. STAGE_SHOTS=<folder> saves screenshots there.

const PAGE = "/phone/versions/stage/index.html";
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
  for (const name of ["demo-day", "big-bro-pager"]) {
    mkdirSync(join(hub.root, "Projects", name), { recursive: true });
    writeFileSync(join(hub.root, "Projects", name, "PLAN.md"), "a project\n");
  }
});
test.afterAll(async () => hub?.close());

async function openStage(page: Page): Promise<string[]> {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${message.text()} ${message.location().url}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`${hub.origin}${PAGE}`);
  return problems;
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.STAGE_SHOTS) return;
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(process.env.STAGE_SHOTS, `${name}.png`) });
}

const labels = (page: Page) => page.locator(".label");

test.describe("on a phone", () => {
  test.use({ ...iPhone15 });

  test("shows the starting ring as glass stand-ins with names, and nothing broke", async ({ page }) => {
    const problems = await openStage(page);
    await expect(labels(page)).toHaveText(["boxcutter", "money crew", "content pipeline"]);
    await expect(page.locator("#empty")).toBeHidden();
    await shoot(page, "phone-ring");
    expect(problems).toEqual([]);
  });

  test("adds and removes a project from the Projects sheet, leaving its folder alone", async ({ page }) => {
    await openStage(page);
    await page.getByRole("button", { name: "Projects" }).click();
    const sheet = page.locator("#sheet");
    await expect(sheet.locator("#off")).toContainText("demo day");
    await expect(sheet.locator("#off")).not.toContainText("big bro pager");
    await sheet.getByRole("button", { name: "Add demo-day" }).click();
    await expect(labels(page)).toHaveCount(4);
    await shoot(page, "phone-sheet");
    await sheet.getByRole("button", { name: "Remove boxcutter" }).click();
    await expect(labels(page)).toHaveText(["money crew", "content pipeline", "demo day"]);
    expect(existsSync(join(hub.root, "Projects", "boxcutter"))).toBe(true);
    await page.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toBeHidden();
  });
});

test.describe("on a Mac", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("fits the ring on a wide screen", async ({ page }) => {
    const problems = await openStage(page);
    await expect(labels(page)).toHaveCount(3);
    for (const label of await labels(page).all()) {
      const box = await label.boundingBox();
      expect(box !== null && box.x > 0 && box.x + box.width < 1440 && box.y > 0 && box.y < 900).toBe(true);
    }
    await shoot(page, "mac-ring");
    expect(problems).toEqual([]);
  });
});
