import { expect, test, type Page } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, REPO, type BootedHub } from "../break-phone/boot";

// Step 152: every crew member with a made body stands on the stage as that 3D body, not the flat sprite.
// Serves the made bodies from data/objects (or BODY_GLBS=<folder>). STAGE_SHOTS=<folder> saves screenshots.

const PAGE = "/phone/versions/stage/index.html";
const BODIES = process.env.BODY_GLBS ?? join(REPO, "data", "objects");
const madeAgents = existsSync(BODIES)
  ? readdirSync(BODIES)
      .filter((name) => /^agent-[a-z-]+\.glb$/.test(name))
      .map((name) => name.slice("agent-".length, -".glb".length))
  : [];
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

async function openWithBodies(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await page.route("**/api/objects/agent-*.glb", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    return route.fulfill({ body: readFileSync(join(BODIES, name)), contentType: "model/gltf-binary" });
  });
  await page.route("**/api/crew-bodies", async (route) => {
    const answer = await (await route.fetch()).json();
    answer.crew = answer.crew.map((entry: { agent: string; body: string | null }) => ({ ...entry, body: madeAgents.includes(entry.agent) ? `/api/objects/agent-${entry.agent}.glb` : null }));
    return route.fulfill({ json: answer });
  });
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".tag[data-agent]")).toHaveCount(10);
  await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 60_000 });
  return problems;
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.STAGE_SHOTS) return;
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(process.env.STAGE_SHOTS, `${name}.png`) });
}

// Ten bodies are about 18 MB to load and light, slow when other tests share the machine.
test.describe.configure({ timeout: 120_000 });

test.describe("on a phone", () => {
  test.use({ ...iPhone15 });

  test("every made body stands in its sprite's place", async ({ page }) => {
    test.skip(madeAgents.length === 0, "no made bodies in data/objects");
    const problems = await openWithBodies(page);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __stage?: { bodies?: () => string[] } }).__stage?.bodies?.() ?? []), { timeout: 60_000 })
      .toEqual(expect.arrayContaining(madeAgents));
    expect(problems).toEqual([]);
    await shoot(page, "bodies-phone");
  });
});

test.describe("on a Mac", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the bodies show on the wide screen too", async ({ page }) => {
    test.skip(madeAgents.length === 0, "no made bodies in data/objects");
    const problems = await openWithBodies(page);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __stage?: { bodies?: () => string[] } }).__stage?.bodies?.() ?? []), { timeout: 60_000 })
      .toEqual(expect.arrayContaining(madeAgents));
    expect(problems).toEqual([]);
    await shoot(page, "bodies-mac");
  });
});
