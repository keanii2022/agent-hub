import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, REPO, type BootedHub } from "../break-phone/boot";
import { layoutProblems, PAGE, settle, watchProblems } from "./stage-kit";

// Step 181: light shows what's really going on, on Hexx and the money crew's safe only.
// Needs the made bodies in data/objects (never in the repo). STAGE_SHOTS=<folder> saves screenshots, STAGE_HOUR=<0-23> sets the light.

const MODELS = join(REPO, "data", "objects");
const made = ["agent-hexx", "money-crew"].every((name) => existsSync(join(MODELS, `${name}.glb`)));
/** Everyone and everything as they really look, so the pictures show the stage Keani sees. */
const modelOf = (name: string) => (existsSync(join(MODELS, `${name}.glb`)) ? `/api/objects/${name}.glb` : null);
let hub: BootedHub;

type Says = { hexx: { thinking: boolean; working: boolean }; "money-crew": { embers: number; done: boolean } };
type Stub = { runningSince?: string | null; doneAt?: string | null; wroteAt?: string; answered?: boolean; onAJob?: boolean };

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());
test.describe.configure({ timeout: 120_000 });
// Pictures are drawn on the real graphics chip, at the sharpness a phone gets; the checks themselves run like every other spec.
const realDrawing = { args: ["--disable-blink-features=AutomationControlled", "--use-angle=metal", "--enable-gpu"] };
test.use({ ...iPhone15, launchOptions: process.env.STAGE_SHOTS ? realDrawing : {} });

async function open(page: Page, stub: Stub): Promise<string[]> {
  const problems = watchProblems(page);
  await page.route("**/api/objects/*.glb", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    return route.fulfill({ body: readFileSync(join(MODELS, name)), contentType: "model/gltf-binary" });
  });
  await page.route("**/api/crew-bodies", async (route) => {
    const answer = await (await route.fetch()).json();
    return route.fulfill({ json: { ...answer, hall: modelOf("hall"), classroom: modelOf("classroom"), crew: answer.crew.map((entry: { agent: string }) => ({ ...entry, body: modelOf(`agent-${entry.agent}`) })) } });
  });
  await page.route("**/api/ring", async (route) => {
    const answer = await (await route.fetch()).json();
    const activity = { runningSince: stub.runningSince ?? null, doneAt: stub.doneAt ?? null };
    return route.fulfill({ json: { ...answer, ring: answer.ring.map((entry: { project: string }) => (entry.project === "money-crew" ? { ...entry, object: modelOf(entry.project), activity } : { ...entry, object: modelOf(entry.project) })) } });
  });
  await page.route("**/api/hall/private", (route) => {
    const turns = stub.wroteAt === undefined ? [] : [{ who: "you", text: "how's it going?", at: stub.wroteAt }, ...(stub.answered === true ? [{ who: "agent", text: "Good.", at: stub.wroteAt }] : [])];
    return route.fulfill({ json: { chats: { hexx: { answering: stub.wroteAt !== undefined && stub.answered !== true, turns } } } });
  });
  await page.route("**/api/houses", async (route) => {
    const answer = await (await route.fetch()).json();
    const hexx = { agent: "hexx", display: "Hexx" };
    return route.fulfill({ json: { ...answer, houses: answer.houses.map((house: object) => (stub.onAJob === true ? { ...house, light: "working", answering: hexx, lastAgent: hexx } : house)) } });
  });
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  if (process.env.STAGE_HOUR) await page.evaluate((hour) => (window as unknown as { __stage: { setHour: (hour: number) => void } }).__stage.setHour(hour), Number(process.env.STAGE_HOUR));
  await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 60_000 });
  await expect.poll(async () => Object.keys(await says(page)).sort(), { timeout: 60_000 }).toEqual(["hexx", "money-crew"]);
  return problems;
}

const says = (page: Page) => page.evaluate(() => (window as unknown as { __stage: { lights: () => unknown } }).__stage.lights()) as Promise<Says>;

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.STAGE_SHOTS) return;
  await page.waitForTimeout(3000);
  await page.screenshot({ path: join(process.env.STAGE_SHOTS, `${name}.png`) });
}

async function shootUpClose(page: Page, name: string): Promise<void> {
  if (!process.env.STAGE_SHOTS) return;
  for (const [called, label] of [["hexx", page.locator('.tag[data-agent="hexx"]')], ["safe", page.locator(".label", { hasText: "money crew" })]] as const) {
    await label.focus();
    await page.keyboard.press("Enter");
    await shoot(page, `${name}-${called}`);
    await page.keyboard.press("Escape");
    await expect(page.locator("#focus")).toBeHidden();
  }
}


test("H10: the hub itself says what's running and what ended well, from its own records", async ({ page }) => {
  const [startedAt, moneyDoneAt, boxDoneAt] = [minutesAgo(3), minutesAgo(30), minutesAgo(90)];
  const lines = (all: object[]) => all.map((line) => `${JSON.stringify(line)}\n`).join("");
  const money = join(hub.root, "Projects", "money-crew");
  const move = { lane: "stall", laneName: "The stall", who: "maya", toDo: "Price the kites", moved: "Priced them", costUsd: null };
  mkdirSync(money, { recursive: true });
  writeFileSync(join(money, "moves.jsonl"), lines([{ ...move, at: moneyDoneAt, ok: true }, { ...move, at: minutesAgo(10), ok: false }]));
  writeFileSync(join(hub.root, "data", "hub-log.jsonl"), lines([
    { at: boxDoneAt, kind: "run_finished", project: "boxcutter", job: "clock parallel", outcome: "ok" },
    { at: minutesAgo(20), kind: "run_finished", project: "boxcutter", job: "clock parallel", outcome: "failed" },
  ]));
  const clock = join(hub.root, "data", "crew-clock.json");
  const running = { job: { kind: "script", script: "money:run" }, startedAt, pid: process.pid };
  writeFileSync(clock, JSON.stringify({ running }));

  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  const read = async () => {
    const { ring } = (await (await page.request.get(`${hub.origin}/api/ring`)).json()) as { ring: { project: string; activity: unknown }[] };
    return Object.fromEntries(ring.map((entry) => [entry.project, entry.activity]));
  };
  expect(await read()).toMatchObject({ "money-crew": { runningSince: startedAt, doneAt: moneyDoneAt }, boxcutter: { runningSince: null, doneAt: boxDoneAt } });

  // A job whose process is gone isn't running, whatever the clock last wrote down.
  writeFileSync(clock, JSON.stringify({ running: { ...running, pid: 2 ** 30 } }));
  expect(await read()).toMatchObject({ "money-crew": { runningSince: null } });
  writeFileSync(clock, "{}");
});

test.describe("on the stage", () => {
  test.skip(!made, "no made bodies in data/objects");

  test("H10: with nothing going on, nothing is lit", async ({ page }) => {
    const problems = await open(page, {});
    expect(await says(page)).toEqual({ hexx: { thinking: false, working: false }, "money-crew": { embers: 0, done: false } });
    await shoot(page, "quiet");
    await shootUpClose(page, "quiet");
    expect(problems).toEqual([]);
  });

  test("Hexx's head opens while your message waits for an answer, and shuts once it's in", async ({ page }) => {
    const stub: Stub = { wroteAt: minutesAgo(0.2), runningSince: minutesAgo(1) };
    const problems = await open(page, stub);
    await expect.poll(async () => (await says(page)).hexx).toEqual({ thinking: true, working: false });
    await shoot(page, "thinking-and-just-started");
    await shootUpClose(page, "thinking-and-just-started");
    stub.answered = true;
    await page.reload();
    await expect.poll(async () => (await says(page)).hexx?.thinking, { timeout: 60_000 }).toBe(false);
    expect(problems).toEqual([]);
  });

  test("Hexx's sweater lights during a job, and the safe's cracks spread the longer its job runs", async ({ page }) => {
    const problems = await open(page, { onAJob: true, runningSince: minutesAgo(25), doneAt: minutesAgo(60) });
    await expect.poll(async () => (await says(page)).hexx).toEqual({ thinking: false, working: true });
    const safe = (await says(page))["money-crew"];
    // A job going beats the last one's finish.
    expect(safe.done).toBe(false);
    expect(safe.embers).toBeGreaterThan(0.9);
    await shoot(page, "working-and-long");
    await shootUpClose(page, "working-and-long");
    expect(problems).toEqual([]);
  });

  test("a finished job stays lit until you open it, and stays seen after a reload", async ({ page }) => {
    const problems = await open(page, { doneAt: minutesAgo(5) });
    expect((await says(page))["money-crew"]).toEqual({ embers: 0, done: true });
    await shoot(page, "done");
    await page.locator(".label", { hasText: "money crew" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#focus-name")).toHaveText("money crew");
    expect((await says(page))["money-crew"].done, "still lit while you look").toBe(true);
    await shoot(page, "done-safe");
    await page.keyboard.press("Escape");
    await expect(page.locator("#focus")).toBeHidden();
    await expect.poll(async () => (await says(page))["money-crew"].done).toBe(false);
    await page.reload();
    await expect.poll(async () => (await says(page))["money-crew"]?.done, { timeout: 60_000 }).toBe(false);
    expect(problems).toEqual([]);
  });
});

// A job under someone's name zooms the stage out a touch. A name needs more room to come back than to stay, so after
// opening and closing anything the Classroom's name used to stay gone.
for (const screen of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 393, height: 659 }, { width: 393, height: 852 }, { width: 430, height: 932 }, { width: 852, height: 393 }]) {
  test(`${screen.width}x${screen.height}: the Classroom and the Hall both have their names back after a visit to someone on a job, clear of every other name`, async ({ page }) => {
    test.skip(!made, "needs the made bodies in data/objects");
    await page.setViewportSize(screen);
    await open(page, { onAJob: true });
    await expect(page.locator('.tag[data-agent="hexx"]')).toHaveAttribute("data-sub", "building");
    await page.locator('.tag[data-agent="hexx"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".classroom-tag")).toHaveCSS("opacity", "0");
    await page.keyboard.press("Escape");
    await expect(page.locator("#focus")).toBeHidden();
    await page.waitForTimeout(4000);
    await shoot(page, `names-${screen.width}x${screen.height}`);
    for (const place of [".classroom-tag", ".hall-tag"]) await expect(page.locator(place)).toHaveCSS("opacity", "1");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await settle(page);
    expect((await layoutProblems(page, screen.width, screen.height)).filter((line) => /Classroom|Hall/.test(line) && !line.includes("apart"))).toEqual([]);
  });
}
