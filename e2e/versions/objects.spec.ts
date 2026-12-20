import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { bootHub, iPhone15, REPO, type BootedHub } from "../break-phone/boot";

// The four modelled objects (step 165, Hall rebuilt in 167) in the real stage lights: the three projects and the Hall building.
// Serves fresh GLBs from OBJECT_GLBS=<folder>, or models them with Blender first when that's unset.
// OBJECT_SHOTS=<folder> saves screenshots there; this spec is for looking, so it only checks they load cleanly.

const PAGE = "/phone/versions/stage/index.html";
const RING = ["boxcutter", "money-crew", "content-pipeline"];
const BLENDER = process.env.BLENDER ?? "/opt/homebrew/bin/blender";
let hub: BootedHub;
let models = "";

async function modelAll(): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), "objects-spec-"));
  const run = promisify(execFile);
  for (const name of [...RING, "hall"]) {
    await run(BLENDER, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", "scripts/blender/model-object.py", "--", name, join(folder, `${name}.glb`)], { cwd: REPO, maxBuffer: 64 * 1024 * 1024 });
  }
  return folder;
}

test.beforeAll(async () => {
  test.setTimeout(600_000);
  models = process.env.OBJECT_GLBS ?? (existsSync(BLENDER) ? await modelAll() : "");
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

/** Opens the stage with every object's address answered from the fresh GLBs; returns what failed and what got served. */
async function openStage(page: Page): Promise<{ problems: string[]; served: Set<string> }> {
  const served = new Set<string>();
  const problems: string[] = [];
  await page.route("**/api/objects/*.glb", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    served.add(name.replace(/\.glb$/, ""));
    return route.fulfill({ body: readFileSync(join(models, name)), contentType: "model/gltf-binary" });
  });
  await page.route("**/api/ring", async (route) => {
    const answer = await (await route.fetch()).json();
    answer.ring = answer.ring.map((entry: { project: string }) => ({ ...entry, object: RING.includes(entry.project) ? `/api/objects/${entry.project}.glb` : null }));
    return route.fulfill({ json: answer });
  });
  await page.route("**/api/crew-bodies", async (route) => {
    const answer = await (await route.fetch()).json();
    return route.fulfill({ json: { ...answer, hall: "/api/objects/hall.glb" } });
  });
  await page.goto(hub.pairLink);
  // The pair link pairs on the door page, then lands on the stage.
  await page.waitForURL(`**${PAGE}`);
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${message.text()} ${message.location().url}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".label")).toHaveCount(3);
  await expect.poll(() => served.size, { timeout: 15_000 }).toBe(4);
  return { problems, served };
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.OBJECT_SHOTS) return;
  mkdirSync(process.env.OBJECT_SHOTS, { recursive: true });
  // Long enough for the GLBs to decode and the focus move to settle.
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(process.env.OBJECT_SHOTS, `${name}.png`) });
}

async function eachForward(page: Page, device: string): Promise<void> {
  await page.locator(".hall-tag").click();
  await expect(page.locator("#focus-name")).toHaveText("Hall");
  await shoot(page, `${device}-hall`);
  await page.keyboard.press("Escape");
  await expect(page.locator("#focus")).toBeHidden();
  for (const project of RING) {
    await page.locator(".label").filter({ hasText: project.replace(/-/g, " ") }).click();
    await expect(page.locator("#focus-name")).toHaveText(project.replace(/-/g, " "));
    await shoot(page, `${device}-${project}`);
    await page.keyboard.press("Escape");
    await expect(page.locator("#focus")).toBeHidden();
  }
}

for (const [device, use] of [
  ["phone", { ...iPhone15 }],
  ["mac", { viewport: { width: 1440, height: 900 } }],
] as const) {
  test.describe(`on a ${device}`, () => {
    // Held still, so every object faces the camera the way it was modelled to.
    test.use({ ...use, reducedMotion: "reduce" });

    test("all four objects load into the stage, and the Hall and each project come forward", async ({ page }) => {
      test.skip(models === "", "no GLBs to show: set OBJECT_GLBS or install Blender");
      test.setTimeout(180_000);
      const { problems, served } = await openStage(page);
      expect([...served].sort()).toEqual(["boxcutter", "content-pipeline", "hall", "money-crew"]);
      await shoot(page, `${device}-ring`);
      await eachForward(page, device);
      expect(problems).toEqual([]);
    });
  });
}
