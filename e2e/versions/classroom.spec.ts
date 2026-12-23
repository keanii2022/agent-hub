import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { drawnBoxes, PAGE, settle, tapWhereItStands, watchProblems } from "./stage-kit";

// The classroom (step 168): tap it, run a blind test, pick, see which was trained, and the score moves.
// Runs go to the test hub's fake claude ("You said: …"): no real run or Blender ever starts.

let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter", "money-crew", "content-pipeline"]);
});
test.afterAll(async () => hub?.close());

test.use({ ...iPhone15 });

async function openStage(page: Page): Promise<string[]> {
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  const problems = watchProblems(page);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".classroom-tag")).toBeVisible();
  return problems;
}

const panel = (page: Page) => page.locator("#focus");

async function openPerson(page: Page, agent: string): Promise<void> {
  await page.locator(".classroom-tag").click();
  await expect(page.locator("#focus-name")).toHaveText("Classroom");
  await panel(page).locator(`.class-person[data-agent="${agent}"]`).click();
  await expect(panel(page).locator('.class-page[data-page="person"]')).toBeVisible();
}

test("the classroom building opens its panel where it stands", async ({ page }) => {
  // Held still like the landing checks: with the gentle sway on, the names may never hold still long enough to aim at.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStage(page);
  await settle(page);
  expect((await tapWhereItStands(page, "Classroom")).opened).toBe("Classroom");
});

test("the building stays in view above its panel", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStage(page);
  await page.locator(".classroom-tag").click();
  await expect(panel(page).locator(".class-person").first()).toBeVisible();
  // The panel slides up first; the building settles into the room left above it.
  await page.waitForTimeout(800);
  const building = (await drawnBoxes(page)).find((each) => each.kind === "classroom");
  const top = (await panel(page).boundingBox())!.y;
  const width = page.viewportSize()!.width;
  expect(building).toBeDefined();
  expect(building!.bottom).toBeLessThanOrEqual(top);
  expect(building!.top).toBeGreaterThanOrEqual(0);
  expect(building!.left).toBeGreaterThanOrEqual(0);
  expect(building!.right).toBeLessThanOrEqual(width);
  expect(building!.bottom - building!.top).toBeGreaterThan(70);
});

test("a tap right after closing the Hall opens the Classroom on the first try", async ({ page }) => {
  // Motion stays on: the slow ease back after a close is the very thing under test.
  const problems = await openStage(page);
  await page.locator(".hall-tag").click();
  await expect(page.locator("#focus-name")).toHaveText("Hall");
  await page.locator("#focus-close").click();
  // No waiting for the stage to ease back: the very next tap has to land.
  const name = await page.locator(".classroom-tag").boundingBox();
  if (name === null) throw new Error("the Classroom's name isn't on screen");
  await page.mouse.click(name.x + name.width / 2, name.y + name.height / 2);
  await expect(page.locator("#focus-name")).toHaveText("Classroom");
  await expect(page.locator("#focus")).toBeVisible();
  expect(problems).toEqual([]);
});

test("tap classroom, run a test, pick blind, then the reveal and the score", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = await openStage(page);
  const runs: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/class-tests/run")) runs.push(request.url());
  });
  await openPerson(page, "hexx");
  const hexxScore = panel(page).locator(".class-count");
  await expect(hexxScore).toHaveText("None judged yet");
  // Nothing runs until Keani taps.
  expect(runs).toEqual([]);

  await panel(page).getByRole("button", { name: "Run Hexx's test" }).click();
  await expect(panel(page).locator(".class-question")).toHaveText("Did it get what I meant, not what I literally said?");
  const a = panel(page).locator('.class-side[data-side="a"]');
  const b = panel(page).locator('.class-side[data-side="b"]');
  await expect(a.locator(".class-words")).toContainText("the hall is also glitching out", { timeout: 30_000 });
  await expect(b.locator(".class-words")).toContainText("the hall is also glitching out");
  await expect(panel(page).getByRole("heading", { name: "Which answer is better?" })).toBeVisible();
  // Blind: no word of which is which before the pick.
  await expect(panel(page).locator(".class-was")).toHaveCount(0);
  await expect(panel(page).locator(".class-page")).not.toContainText(/training|trained|blank/i);
  expect(runs).toHaveLength(1);

  // Left for later, it waits on top of the crew's list.
  await panel(page).getByRole("button", { name: "Hexx" }).click();
  await panel(page).getByRole("button", { name: "Everyone" }).click();
  await panel(page).getByRole("button", { name: /Which answer is better/ }).click();
  await panel(page).getByRole("button", { name: "Pick A" }).click();
  await expect(a.locator(".class-was")).toHaveText(/^(with training|plain)$/);
  const wonByTraining = (await a.locator(".class-was").textContent()) === "with training";
  await expect(b.locator(".class-was")).toHaveText(wonByTraining ? "plain" : "with training");
  await expect(panel(page).getByRole("heading", { name: wonByTraining ? "You picked A. The training won." : "You picked A. Plain won, no training." })).toBeVisible();
  // Judged, it's off the list, the score moved and the next test can be run.
  await panel(page).getByRole("button", { name: "Everyone" }).click();
  await expect(panel(page).locator(".class-waiting")).toHaveCount(0);
  await panel(page).locator('.class-person[data-agent="hexx"]').click();
  await expect(hexxScore).toHaveText(wonByTraining ? "Training won 1 · Plain won 0 · Both bad 0" : "Training won 0 · Plain won 1 · Both bad 0");
  await expect(panel(page).getByRole("button", { name: "Run Hexx's test" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("tests made from Keani's chats show up, the newest 3 first and the rest on a tap", async ({ page }) => {
  const folder = join(hub.root, "data", "training", "tests", "sora");
  mkdirSync(folder, { recursive: true });
  for (const day of [10, 11, 12, 13]) {
    const id = `chat-note-${day}`;
    writeFileSync(join(folder, `${id}.json`), JSON.stringify({ id, agent: "sora", ask: `chat ask ${day}`, question: "Would you use it as-is?", output: "image", from: `Keani's chat 2026-12-${day}`, at: `2026-12-${day}T10:00:00Z` }));
  }
  const problems = await openStage(page);
  await openPerson(page, "sora");
  const soraTests = panel(page).locator(".class-test .class-ask");
  await expect(soraTests).toHaveText(["“chat ask 13”", "“chat ask 12”", "“chat ask 11”"]);
  await panel(page).getByRole("button", { name: "2 more" }).click();
  await expect(soraTests).toHaveCount(5);
  await expect(panel(page).getByRole("button", { name: /more$/ })).toHaveCount(0);
  expect(problems).toEqual([]);
});

/** The smallest real 3D file: one flat-coloured box, `wide` by `tall` by 1. */
function boxGlb(wide: number, tall: number): Buffer {
  const [x, z] = [wide / 2, 0.5];
  const corners = new Float32Array([-x, 0, -z, x, 0, -z, x, tall, -z, -x, tall, -z, -x, 0, z, x, 0, z, x, tall, z, -x, tall, z]);
  const faces = new Uint16Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]);
  const shape = Buffer.concat([Buffer.from(corners.buffer), Buffer.from(faces.buffer)]);
  const words = JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.3, 1], metallicFactor: 0 } }],
    buffers: [{ byteLength: shape.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: corners.byteLength },
      { buffer: 0, byteOffset: corners.byteLength, byteLength: faces.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-x, 0, -z], max: [x, tall, z] },
      { bufferView: 1, componentType: 5123, count: faces.length, type: "SCALAR" },
    ],
  });
  const json = Buffer.from(words.padEnd(Math.ceil(words.length / 4) * 4));
  const part = (kind: string, bytes: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(bytes.length, 0);
    head.write(kind, 4, "latin1");
    return Buffer.concat([head, bytes]);
  };
  const body = Buffer.concat([part("JSON", json), part("BIN\0", shape)]);
  const head = Buffer.alloc(12);
  head.write("glTF", 0, "latin1");
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}

test("Sora's two objects turn together, one can be made bigger, and the pick still works", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const run = join(hub.root, "data", "classroom", "runs", "sora-objects");
  for (const [side, glb] of [["a", boxGlb(2, 1)], ["b", boxGlb(1, 2)]] as const) {
    mkdirSync(join(run, side), { recursive: true });
    writeFileSync(join(run, side, "object.glb"), glb);
    writeFileSync(join(run, `${side}.done.json`), JSON.stringify({ runId: `run-${side}`, exitCode: 0 }));
  }
  writeFileSync(
    join(run, "match.json"),
    JSON.stringify({ id: "sora-objects", test: "hall-building", agent: "sora", startedAt: "2026-12-22T10:00:00Z", trained: "b", runs: { a: { runId: "run-a", pid: 1 }, b: { runId: "run-b", pid: 1 } } }),
  );
  const problems = await openStage(page);
  // Someone else's test can still start while Sora's waits.
  await openPerson(page, "hexx");
  await expect(panel(page).getByRole("button", { name: "Run Hexx's test" })).toBeVisible();
  await panel(page).getByRole("button", { name: "Everyone" }).click();
  await panel(page).locator(".class-waiting", { hasText: "Sora's test is ready" }).click();

  const a = panel(page).getByRole("button", { name: "Answer A in 3D" });
  const b = panel(page).getByRole("button", { name: "Answer B in 3D" });
  await expect(a).toHaveClass(/ready/);
  await expect(b).toHaveClass(/ready/);
  const looks = () => panel(page).locator(".class-turn-object").evaluateAll((all) => all.map((each) => (each as HTMLCanvasElement).toDataURL()));
  const painted = () =>
    panel(page).locator(".class-turn-object").evaluateAll((all) =>
      all.map((each) => {
        const canvas = each as HTMLCanvasElement;
        const seen = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
        return seen.filter((value, at) => at % 4 === 3 && value > 200).length / (seen.length / 4);
      }),
    );
  await expect.poll(async () => Math.min(...(await painted()))).toBeGreaterThan(0.1);
  // Side by side, both in sight.
  const [boxA, boxB] = [(await a.boundingBox())!, (await b.boundingBox())!];
  expect(Math.abs(boxA.y - boxB.y)).toBeLessThan(2);
  const picks = (await panel(page).locator(".class-picks").boundingBox())!;
  expect(boxA.y + boxA.height * 0.8).toBeLessThan(picks.y);

  const before = await looks();
  await page.mouse.move(boxA.x + 30, boxA.y + 60);
  await page.mouse.down();
  await page.mouse.move(boxA.x + 130, boxA.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await looks()).map((look, at) => look !== before[at])).toEqual([true, true]);
  // That was a turn, not a tap.
  await expect(panel(page).locator(".class-side.bigger")).toHaveCount(0);
  await b.click();
  await expect(panel(page).locator('.class-side.bigger[data-side="b"]')).toHaveCount(1);
  await expect.poll(async () => (await b.boundingBox())!.width).toBeGreaterThan(boxB.width * 1.7);
  const bigB = (await b.boundingBox())!;
  const body = (await panel(page).locator(".focus-body").boundingBox())!;
  expect(bigB.y).toBeGreaterThanOrEqual(body.y);
  expect(bigB.y + bigB.height).toBeLessThan(picks.y + 1);
  await b.click();
  await expect(panel(page).locator(".class-side.bigger")).toHaveCount(0);
  await expect(panel(page).locator(".class-was")).toHaveCount(0);

  await panel(page).getByRole("button", { name: "Pick B" }).click();
  await expect(panel(page).getByRole("heading", { name: "You picked B. The training won." })).toBeVisible();
  await expect(b).toHaveClass(/ready/);
  expect(problems).toEqual([]);
});
