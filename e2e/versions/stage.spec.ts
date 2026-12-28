import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";

// The 3D home (phone/versions/stage/): the projects on their own bases on a dark glass stage, each with
// what it's for under its name (step 167), with add and remove from the Projects sheet. STAGE_SHOTS=<folder> saves screenshots there.

const PAGE = "/phone/versions/stage/index.html";
let hub: BootedHub;

function writeMoney(): string {
  const folder = join(mkdtempSync(join(tmpdir(), "stage-money-")), "money-crew");
  mkdirSync(join(folder, "lanes"), { recursive: true });
  writeFileSync(join(folder, "lanes", "kit.md"), "# Starter kit\n\nStatus: live\n\n## Numbers\nSales: 120\nCosts: 30\n\n## To do\n- [ ] sora: make the cover\n");
  writeFileSync(join(folder, "moves.jsonl"), `${JSON.stringify({ at: "2026-12-17T10:00:00Z", lane: "kit", laneName: "Starter kit", who: "benjamin", toDo: "price it", moved: "Priced the starter kit at $24.", ok: true, costUsd: null })}\n`);
  return folder;
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  process.env.HUB_MONEY_FOLDER = writeMoney();
  hub = await bootHub(["boxcutter"]);
  for (const name of ["demo-day", "big-bro-pager"]) {
    mkdirSync(join(hub.root, "Projects", name), { recursive: true });
    writeFileSync(join(hub.root, "Projects", name, "PLAN.md"), "a project\n");
  }
});
test.afterAll(async () => hub?.close());

async function openStage(page: Page): Promise<string[]> {
  await page.goto(hub.pairLink);
  // The pair link pairs on the door page, then lands on the stage.
  await page.waitForURL(`**${PAGE}`);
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
const panel = (page: Page) => page.locator("#focus");

/** The front piece (lowest name on screen) and a point on its glass, just above its name. */
async function frontPiece(page: Page): Promise<{ name: string; x: number; y: number }> {
  await expect(labels(page)).toHaveCount(3);
  const found = await labels(page).evaluateAll((all) =>
    all
      .map((label) => ({ name: label.textContent ?? "", box: label.getBoundingClientRect() }))
      .sort((one, other) => other.box.top - one.box.top)
      .map(({ name, box }) => ({ name, x: box.left + box.width / 2, y: box.top - 36 }))[0],
  );
  return found;
}

test.describe("on a phone", () => {
  test.use({ ...iPhone15 });

  test("shows the starting projects with names and what each is for, and nothing broke", async ({ page }) => {
    const problems = await openStage(page);
    await expect(labels(page)).toHaveText(["boxcutter", "money crew", "content pipeline"]);
    expect(await labels(page).evaluateAll((all) => all.map((label) => (label as HTMLElement).dataset.sub ?? ""))).toEqual(["business", "money", "portfolio"]);
    await expect(labels(page).filter({ hasText: "money crew" })).toHaveAccessibleName("money crew, money");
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
    // A new project has no purpose yet: just its name, no empty second line.
    const demo = labels(page).filter({ hasText: "demo day" });
    await expect(demo).toHaveText("demo day");
    await expect(demo).not.toHaveAttribute("data-sub", /./);
    await shoot(page, "phone-sheet");
    // One tap only asks; Keep leaves it where it is.
    await sheet.getByRole("button", { name: "Remove boxcutter" }).click();
    await expect(sheet.locator("#on")).toContainText("Take boxcutter off the stage? Its files stay.");
    await shoot(page, "phone-sheet-remove");
    await sheet.getByRole("button", { name: "Keep boxcutter on the stage" }).click();
    await expect(labels(page)).toHaveCount(4);
    await sheet.getByRole("button", { name: "Remove boxcutter" }).click();
    await sheet.getByRole("button", { name: "Take boxcutter off the stage" }).click();
    await expect(labels(page)).toHaveText(["money crew", "content pipeline", "demo day"]);
    // Removing one keeps the others' purposes.
    expect(await labels(page).evaluateAll((all) => all.map((label) => (label as HTMLElement).dataset.sub ?? ""))).toEqual(["money", "portfolio", ""]);
    expect(existsSync(join(hub.root, "Projects", "boxcutter"))).toBe(true);
    await page.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toBeHidden();
  });

  test("the Projects sheet says when a project's 3D object isn't there yet", async ({ page }) => {
    await page.route("**/api/ring", async (route) => {
      const answer = await (await route.fetch()).json();
      // The hub is shared between tests, so what's on the stage is said here.
      const on = ["money-crew", "content-pipeline", "demo-day"].map((project) => ({ purpose: "", ...answer.ring.find((entry: { project: string }) => entry.project === project), project }));
      return route.fulfill({ json: { ...answer, ring: on.map((entry: { project: string }) => ({ ...entry, object: entry.project === "money-crew" ? "/x.glb" : null, build: entry.project === "content-pipeline" ? "failed" : "making" })) } });
    });
    await page.route("**/x.glb", (route) => route.fulfill({ status: 404 }));
    await openStage(page);
    await page.getByRole("button", { name: "Projects" }).click();
    const rows = page.locator("#sheet #on li");
    await expect(rows.filter({ hasText: "content pipeline" })).toContainText("Its 3D object didn't get made");
    await expect(rows.filter({ hasText: "demo day" })).toContainText("Its 3D object is being made");
    await expect(rows.filter({ hasText: "money crew" })).not.toContainText("3D object");
    await shoot(page, "phone-sheet-objects");
  });

  test("tapping a piece brings it forward with its panel, and Close puts it back", async ({ page }) => {
    const problems = await openStage(page);
    // Read where the front piece stands once the stage is shown: while it's still opening, things are still arriving.
    await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 15_000 });
    const front = await frontPiece(page);
    await page.mouse.click(front.x, front.y);
    await expect(panel(page)).toBeVisible();
    await expect(page.locator("#focus-name")).toHaveText(front.name);
    await expect(panel(page).locator(".focus-part, .focus-calm").first()).toBeVisible();
    await panel(page).getByRole("button", { name: "Close" }).click();
    await expect(panel(page)).toBeHidden();
    await expect(labels(page).first()).toHaveCSS("pointer-events", "auto");
    expect(problems).toEqual([]);
  });

  test("a name opens its project too, and the money crew shows its earnings", async ({ page }) => {
    const problems = await openStage(page);
    await labels(page).filter({ hasText: "money crew" }).click();
    await expect(page.locator("#focus-name")).toHaveText("money crew");
    await expect(panel(page)).toContainText("Benjamin: Priced the starter kit at $24.");
    await expect(panel(page)).toContainText("$120.00 in sales");
    await expect(panel(page)).toContainText("$90.00 profit");
    await expect(panel(page)).toContainText("Nothing needs you.");
    await expect(panel(page).locator(".who")).toHaveText(["Benjamin", "Sora"]);
    await shoot(page, "phone-project");
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    expect(problems).toEqual([]);
  });

  test("a drag turns the ring without opening anything, and a tap outside closes", async ({ page }) => {
    await openStage(page);
    const front = await frontPiece(page);
    await page.mouse.move(front.x, front.y);
    await page.mouse.down();
    await page.mouse.move(front.x + 60, front.y, { steps: 4 });
    await page.mouse.move(front.x + 140, front.y, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    await expect(panel(page)).toBeHidden();
    await labels(page).first().click();
    await expect(panel(page)).toBeVisible();
    await page.mouse.click(30, 110);
    await expect(panel(page)).toBeHidden();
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

  test("a click opens a project in a panel that fits the wide screen", async ({ page }) => {
    const problems = await openStage(page);
    const front = await frontPiece(page);
    await page.mouse.click(front.x, front.y);
    await expect(page.locator("#focus-name")).toHaveText(front.name);
    await expect(panel(page).locator(".focus-part, .focus-calm").first()).toBeVisible();
    const box = await panel(page).boundingBox();
    expect(box !== null && box.width <= 520 && box.x > 400 && box.y + box.height <= 900).toBe(true);
    await shoot(page, "mac-project");
    await page.getByRole("button", { name: "Close" }).click();
    await expect(panel(page)).toBeHidden();
    expect(problems).toEqual([]);
  });
});
