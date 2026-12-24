import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { bootHub, REPO, type BootedHub } from "../break-phone/boot";
import { AMBER, CREW, PAGE, PURPOSES, RING, TAP_PX, drawnBoxes, layoutProblems, namesOnObjects, objectProblems, px, roomOf, settle, shownNames, tapWhereItStands, watchProblems, type Name } from "./stage-kit";

// The 3D home's first view (step 167): the Hall is its own building with the whole crew gathered round it,
// and the projects sit below on their own bases with a purpose under each name. On phones, a tablet,
// a Mac and a phone on its side: every name readable, on screen and clear of the others; every person,
// the Hall building and every project opens by tapping where it stands; nothing overlaps at rest or
// while it moves; then the breaking: taps mid-swipe, the Hall mid-turn, a resize mid-motion.
// Serves GLBs from OBJECT_GLBS=<folder> (or models them with Blender first). LANDING_SHOTS=<folder> saves screenshots.

const MANY = ["demo-day", "big-bro-pager", "approval-desk", "portfolio-site", "kids-classes"];
const BLENDER = process.env.BLENDER ?? "/opt/homebrew/bin/blender";
/** The names should spread over at least this share of the room between the top buttons and the hint. */
const SPREAD = 0.45;
/** A name you have to squint at isn't readable. */
const READABLE_PX = 10;

const SIZES = [
  { name: "phone 375x667", width: 375, height: 667, touch: true },
  // iPhone Pro and Pro Max in Safari, with its own bars taking the rest.
  { name: "phone 402x714", width: 402, height: 714, touch: true },
  { name: "phone 430x740", width: 430, height: 740, touch: true },
  { name: "tablet 820x1180", width: 820, height: 1180, touch: true },
  { name: "mac 1440x900", width: 1440, height: 900, touch: false },
  { name: "landscape 852x393", width: 852, height: 393, touch: true },
] as const;

let hub: BootedHub;
let models = "";

async function modelAll(): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), "landing-spec-"));
  const run = promisify(execFile);
  for (const name of [...RING, "hall"]) {
    await run(BLENDER, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", "scripts/blender/model-object.py", "--", name, join(folder, `${name}.glb`)], { cwd: REPO, maxBuffer: 64 * 1024 * 1024 });
  }
  return folder;
}

function writeMoney(): string {
  const folder = join(mkdtempSync(join(tmpdir(), "landing-money-")), "money-crew");
  mkdirSync(join(folder, "lanes"), { recursive: true });
  writeFileSync(join(folder, "lanes", "kit.md"), "# Starter kit\n\nStatus: live\n\n## Numbers\nSales: 120\nCosts: 30\n");
  writeFileSync(join(folder, "moves.jsonl"), "");
  return folder;
}

test.beforeAll(async () => {
  test.setTimeout(600_000);
  process.env.HUB_MONEY_FOLDER = writeMoney();
  models = process.env.OBJECT_GLBS ?? (existsSync(BLENDER) ? await modelAll() : "");
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

type RingEntry = { project: string; object: string | null; waiting?: boolean; purpose?: string | null };
type Options = {
  extra?: string[];
  /** Only these projects on the ring. */
  only?: string[];
  waiting?: string;
  /** Purposes to set (or `null` to clear) per project, on top of what the hub says. */
  purposes?: Record<string, string | null>;
  /** Crew members (agent ids) waiting on Keani. */
  asking?: string[];
  /** A crew member (agent id) on a job right now. */
  working?: string;
  /** Skip waiting for everything to hold still (for the moving tests). */
  moving?: boolean;
};

/** Opens the landing screen with the real GLBs and optionally a bigger, waiting or re-purposed ring; returns what went wrong. */
async function openLanding(page: Page, { extra = [], only = RING, waiting, purposes = {}, asking = [], working, moving = false }: Options = {}): Promise<string[]> {
  if (models !== "") {
    await page.route("**/api/objects/*.glb", (route) => {
      const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
      return route.fulfill({ body: readFileSync(join(models, name)), contentType: "model/gltf-binary" });
    });
    await page.route("**/api/crew-bodies", async (route) => {
      const answer = await (await route.fetch()).json();
      // The classroom's made model shows too when the folder has one (step 168).
      return route.fulfill({ json: { ...answer, hall: "/api/objects/hall.glb", ...(existsSync(join(models, "classroom.glb")) && { classroom: "/api/objects/classroom.glb" }) } });
    });
  }
  await page.route("**/api/ring", async (route) => {
    const answer = await (await route.fetch()).json();
    const ring: RingEntry[] = answer.ring.filter((entry: RingEntry) => only.includes(entry.project)).map((entry: RingEntry) => ({ ...entry, object: models !== "" && RING.includes(entry.project) ? `/api/objects/${entry.project}.glb` : entry.object }));
    for (const project of extra) ring.push({ project, object: null, waiting: false });
    for (const entry of ring) if (entry.project in purposes) entry.purpose = purposes[entry.project];
    if (waiting !== undefined) for (const entry of ring) entry.waiting = entry.project === waiting;
    return route.fulfill({ json: { ...answer, ring } });
  });
  if (asking.length > 0) {
    await page.route("**/api/asks", (route) =>
      route.fulfill({ json: { asks: asking.map((from, index) => ({ project: "boxcutter", askId: `a${index}`, from: from[0].toUpperCase() + from.slice(1), title: "Pick a cover", fullText: "Which cover?", waitedMs: 60_000, isUrgent: false, choices: [] })) } }),
    );
  }
  if (working !== undefined) {
    // A house mid-job with this member as its last agent is how the hub says someone's working.
    await page.route("**/api/houses", async (route) => {
      const answer = await (await route.fetch()).json();
      const houses = (answer.houses ?? []).map((house: Record<string, unknown>, index: number) => (index === 0 ? { ...house, answering: null, working: "Building step 3", lastAgent: { agent: working } } : house));
      return route.fulfill({ json: { ...answer, houses } });
    });
  }
  await page.goto(hub.pairLink);
  // The pair link pairs on the door page, then lands on the stage.
  await page.waitForURL(`**${PAGE}`);
  const problems = watchProblems(page);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".label")).toHaveCount(only.length + extra.length);
  await expect(page.locator(".tag[data-agent]")).toHaveCount(CREW.length);
  if (moving) await page.waitForTimeout(1500);
  else await settle(page);
  return problems;
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.LANDING_SHOTS) return;
  mkdirSync(process.env.LANDING_SHOTS, { recursive: true });
  await page.screenshot({ path: join(process.env.LANDING_SHOTS, `${name}.png`) });
}

/** A finger drag across the screen at height `y`, this share of the width, with no wait after. */
async function drag(page: Page, x: number, y: number, across: number, steps = 8): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) await page.mouse.move(x + (across * step) / steps, y);
  await page.mouse.up();
}

const hallName = async (page: Page) => (await shownNames(page)).find((name) => name.kind === "hall")!;
const frontProject = async (page: Page) => (await shownNames(page)).filter((name) => name.kind === "project").sort((a, b) => b.top - a.top)[0];

/** Reads names and 3D things every ~120ms for this long, keeping each distinct problem once. */
async function sampleWhileMoving(page: Page, width: number, height: number, ms: number, withObjects: boolean): Promise<string[]> {
  const seen = new Set<string>();
  const until = Date.now() + ms;
  while (Date.now() < until) {
    for (const line of await layoutProblems(page, width, height)) seen.add(line.replace(/[\d.]+px/g, "Npx"));
    if (withObjects) for (const line of await objectProblems(page, width, height)) seen.add(line.replace(/\(.*\)/, ""));
    await page.waitForTimeout(120);
  }
  return [...seen];
}

// Three is Keani's ring; two and four are one project dropped or added.
for (const count of [2, 3, 4]) {
  test.describe("a phone on its side", () => {
    test.use({ viewport: { width: 852, height: 393 }, hasTouch: true, reducedMotion: "reduce" });

    test(`${count} projects never cross each other, all the way round the ring`, async ({ page }) => {
      test.skip(models === "", "no GLBs: set OBJECT_GLBS or install Blender");
      test.setTimeout(180_000);
      const problems = await openLanding(page, { extra: count === 4 ? ["demo-day"] : [], only: count === 2 ? RING.slice(0, 2) : undefined });
      const front = await frontProject(page);
      // A finger resting on the ring keeps it from settling back onto a seat between readings.
      await page.mouse.move(852 * 0.3, front.top - 20);
      await page.mouse.down();
      const crossed = new Set<string>();
      let sat = "";
      for (let step = 0; step <= 12; step += 1) {
        await page.evaluate((spin) => (window as unknown as { __stage: { spin: (turned: number) => void } }).__stage.spin(spin), (step / 12) * ((Math.PI * 2) / count));
        const seats = async () => JSON.stringify((await drawnBoxes(page)).filter((thing) => thing.kind === "project").map((thing) => Math.round(thing.left)));
        await expect.poll(seats, { message: "the ring didn't turn" }).not.toBe(sat);
        sat = await seats();
        for (const line of await objectProblems(page, 852, 393)) crossed.add(line);
      }
      await page.mouse.up();
      expect([...crossed]).toEqual([]);
      expect(problems).toEqual([]);
    });
  });
}

for (const size of SIZES) {
  test.describe(`on ${size.name}`, () => {
    // Held still so the names can be measured; the moving tests switch motion back on.
    test.use({ viewport: { width: size.width, height: size.height }, isMobile: size.touch && size.width < 800, hasTouch: size.touch, reducedMotion: "reduce" });
    test.setTimeout(180_000);

    test("the whole crew, the Hall and every project are named, readable, on screen and clear of each other", async ({ page }) => {
      const problems = await openLanding(page);
      await shoot(page, `${size.name}-landing`);
      const names = await shownNames(page);
      expect.soft(names.filter((name) => name.kind === "project").map((name) => name.text).sort()).toEqual(["boxcutter", "content pipeline", "money crew"]);
      expect.soft(names.filter((name) => name.kind === "hall").map((name) => name.text)).toEqual(["Hall"]);
      const crew = names.filter((name) => name.kind === "crew");
      expect.soft(crew.map((name) => name.text).sort(), `${crew.length} of ${CREW.length} crew names show`).toEqual(CREW);
      const faint = names.filter((name) => name.opacity < 0.6 || name.wordsTall < READABLE_PX).map((name) => `"${name.text}" (${Math.round(name.opacity * 100)}% seen, ${px(name.wordsTall)}px tall)`);
      expect.soft(faint, "names too faint or small to read").toEqual([]);
      expect.soft(await layoutProblems(page, size.width, size.height)).toEqual([]);
      expect(problems).toEqual([]);
    });

    test("each project says what it's for under its name, from the ring's data", async ({ page }) => {
      const problems = await openLanding(page);
      const subs = Object.fromEntries((await shownNames(page)).filter((name) => name.kind === "project").map((name) => [name.text, name.sub]));
      expect(subs).toEqual(PURPOSES);
      for (const [project, purpose] of Object.entries(PURPOSES)) {
        await expect(page.locator(".label", { hasText: project })).toHaveAccessibleName(`${project}, ${purpose}`);
      }
      expect(problems).toEqual([]);
    });

    test("no 3D thing runs off screen or sits on another, and no name sits on someone else", async ({ page }) => {
      const problems = await openLanding(page);
      expect.soft(await objectProblems(page, size.width, size.height)).toEqual([]);
      expect.soft(await namesOnObjects(page)).toEqual([]);
      const kinds = (await drawnBoxes(page)).map((thing) => thing.kind);
      expect.soft(kinds.filter((kind) => kind === "hall"), "one Hall building drawn").toHaveLength(1);
      expect.soft(kinds.filter((kind) => kind === "member"), "every crew member drawn").toHaveLength(CREW.length);
      // Nobody hides behind the building: at most a shoulder of anyone may sit inside the Hall's box.
      const drawn = await drawnBoxes(page);
      const hall = drawn.find((thing) => thing.kind === "hall")!;
      const behindHall = drawn
        .filter((thing) => thing.kind === "member")
        .filter((thing) => {
          const wide = Math.max(0, Math.min(thing.right, hall.right) - Math.max(thing.left, hall.left));
          const tall = Math.max(0, Math.min(thing.bottom, hall.bottom) - Math.max(thing.top, hall.top));
          return (wide * tall) / ((thing.right - thing.left) * (thing.bottom - thing.top)) > 0.25;
        })
        .map((thing) => thing.name);
      expect.soft(behindHall, "crew standing behind the Hall").toEqual([]);
      const crewShown = (await shownNames(page)).filter((name) => name.kind === "crew").map((name) => name.text).sort();
      expect.soft(crewShown, "every crew name shows at rest").toEqual(CREW);
      expect(problems).toEqual([]);
    });

    test("the stage isn't cramped: the names spread over the screen", async ({ page }) => {
      await openLanding(page);
      const names = await shownNames(page);
      const { topBottom, hintTop } = await roomOf(page);
      const room = Math.min(hintTop, size.height) - topBottom;
      const used = Math.max(...names.map((name) => name.bottom)) - Math.min(...names.map((name) => name.top));
      expect(px(used / room), `names use ${px(used)}px of ${px(room)}px tall room`).toBeGreaterThanOrEqual(SPREAD);
      const wide = Math.max(...names.map((name) => name.right)) - Math.min(...names.map((name) => name.left));
      expect(px(wide / size.width), `names use ${px(wide)}px of ${size.width}px wide`).toBeGreaterThanOrEqual(SPREAD);
    });

    test("the crew gathers round the Hall, above the projects", async ({ page }) => {
      await openLanding(page);
      const names = await shownNames(page);
      const hall = names.find((name) => name.kind === "hall")!;
      const middle = (name: Name) => (name.left + name.right) / 2;
      const crew = names.filter((name) => name.kind === "crew");
      expect.soft(crew.filter((name) => middle(name) < middle(hall)).length, "crew on the Hall's left").toBeGreaterThanOrEqual(2);
      expect.soft(crew.filter((name) => middle(name) > middle(hall)).length, "crew on the Hall's right").toBeGreaterThanOrEqual(2);
      const lowestCrew = Math.max(...crew.map((name) => name.bottom), hall.bottom);
      const highestProject = Math.min(...names.filter((name) => name.kind === "project").map((name) => name.top));
      expect(lowestCrew, "a crew name sits down among the projects").toBeLessThan(highestProject);
    });

    test("the top buttons and every name are big enough to tap", async ({ page }) => {
      await openLanding(page);
      const small: string[] = [];
      for (const pill of await page.locator("header.top .pill").all()) {
        const box = (await pill.boundingBox())!;
        if (box.height < TAP_PX) small.push(`"${(await pill.textContent())?.trim()}" button is ${px(box.height)}px tall`);
      }
      for (const name of await shownNames(page)) {
        // Half a pixel of give for sub-pixel placement.
        if (name.tapTall < TAP_PX - 0.5 || name.tapWide < TAP_PX - 0.5) small.push(`"${name.text}" taps in ${px(name.tapWide)}x${px(name.tapTall)}px`);
      }
      expect(small).toEqual([]);
    });

    test("tapping each person, the Hall building and each project where it stands opens that one", async ({ page }) => {
      test.skip(models === "", "no GLBs: set OBJECT_GLBS or install Blender");
      const problems = await openLanding(page);
      const wrong: string[] = [];
      for (const name of await shownNames(page)) {
        const { opened, at } = await tapWhereItStands(page, name.text);
        if (opened !== name.text) wrong.push(`tap at "${name.text}" (${at}) opened ${opened === "" ? "nothing" : `"${opened}"`}`);
      }
      // Nobody hides fully behind the Hall: everyone opened from where they stand.
      expect(wrong).toEqual([]);
      expect(problems).toEqual([]);
    });

    test("nothing overlaps or leaves the screen while it moves", async ({ page }) => {
      test.setTimeout(240_000);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const problems = await openLanding(page, { moving: true });
      const idle = await sampleWhileMoving(page, size.width, size.height, 2500, true);
      const front = await frontProject(page);
      await drag(page, size.width * 0.3, front.top - 20, size.width * 0.35);
      const projects = await sampleWhileMoving(page, size.width, size.height, 2500, true);
      const hall = await hallName(page);
      await drag(page, size.width * 0.3, hall.top - 30, size.width * 0.35);
      const crew = await sampleWhileMoving(page, size.width, size.height, 2500, true);
      expect.soft(idle, "while idle").toEqual([]);
      expect.soft(projects, "while the projects turn").toEqual([]);
      expect.soft(crew, "while the Hall turns").toEqual([]);
      expect(problems).toEqual([]);
    });

    test("a swipe turns the projects without opening anything, and a tap still lands right after", async ({ page }) => {
      const problems = await openLanding(page);
      const where = async () => new Map((await shownNames(page)).filter((name) => name.kind === "project").map((name) => [name.text, name.left]));
      const before = await where();
      const front = await frontProject(page);
      await drag(page, size.width * 0.3, front.top - 20, size.width * 0.35);
      await settle(page);
      expect(await page.locator("#focus").isHidden(), "the swipe opened something").toBe(true);
      const after = await where();
      expect([...before].some(([text, left]) => !after.has(text) || Math.abs((after.get(text) ?? 0) - left) > 20), "the projects didn't turn").toBe(true);
      expect(await layoutProblems(page, size.width, size.height)).toEqual([]);
      if (models !== "") {
        const nowFront = await frontProject(page);
        expect((await tapWhereItStands(page, nowFront.text)).opened).toBe(nowFront.text);
      }
      expect(problems).toEqual([]);
    });

    test("eight projects still fit, apart, on screen and each with a clean name", async ({ page }) => {
      const problems = await openLanding(page, { extra: MANY });
      await shoot(page, `${size.name}-eight`);
      const shown = (await shownNames(page)).filter((name) => name.kind === "project");
      expect.soft(shown.length, `only ${shown.length} of 8 project names show`).toBe(8);
      expect.soft(shown.filter((name) => /null|undefined/.test(`${name.text} ${name.sub}`)).map((name) => name.text)).toEqual([]);
      expect.soft(await layoutProblems(page, size.width, size.height)).toEqual([]);
      expect.soft(await objectProblems(page, size.width, size.height)).toEqual([]);
      expect(problems).toEqual([]);
    });

    test("seven projects, the crew's names still stand clear of each other on a phone", async ({ page }) => {
      test.skip(size.width >= 500, "the crew is only drawn bigger on a phone");
      const problems = await openLanding(page, { extra: MANY.slice(0, 4) });
      expect.soft((await shownNames(page)).filter((name) => name.kind === "project").length).toBe(7);
      expect.soft(await layoutProblems(page, size.width, size.height)).toEqual([]);
      expect.soft(await objectProblems(page, size.width, size.height)).toEqual([]);
      expect(problems).toEqual([]);
    });

    test("with eight projects on an upright phone the classroom is a pill under the Hall's tag, and it opens", async ({ page }) => {
      test.skip(size.width >= 500, "only upright phones are too tight for the classroom building");
      const problems = await openLanding(page, { extra: MANY });
      expect((await drawnBoxes(page)).map((box) => box.kind)).not.toContain("classroom");
      const pill = (await page.locator(".classroom-tag").boundingBox())!;
      const hallTag = (await page.locator(".hall-tag").boundingBox())!;
      // Right under the Hall's tag, near its middle (a name may slide a little to clear another).
      expect(Math.abs(pill.x + pill.width / 2 - (hallTag.x + hallTag.width / 2))).toBeLessThan(16);
      expect(pill.y).toBeGreaterThan(hallTag.y + hallTag.height / 2);
      expect(pill.y - (hallTag.y + hallTag.height)).toBeLessThan(30);
      await page.locator(".classroom-tag").click();
      await expect(page.locator("#focus-name")).toHaveText("Classroom");
      expect(problems).toEqual([]);
    });
  });
}

test.describe("a project's purpose comes from ring data", () => {
  test.use({ viewport: { width: 402, height: 714 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });

  test("a custom purpose shows as set, and a project with none renders with just its name", async ({ page }) => {
    const problems = await openLanding(page, { extra: ["demo-day"], purposes: { "demo-day": "side quest", "content-pipeline": null } });
    const demo = page.locator(".label", { hasText: "demo day" });
    await expect(demo).toHaveAttribute("data-sub", "side quest");
    await expect(demo).toHaveAccessibleName("demo day, side quest");
    const bare = page.locator(".label", { hasText: "content pipeline" });
    await expect(bare).toHaveText("content pipeline");
    await expect(bare).not.toHaveAttribute("data-sub", /./);
    await expect(bare).toHaveAccessibleName("content pipeline");
    expect(await bare.evaluate((label) => getComputedStyle(label, "::after").content)).toMatch(/^(none|normal)$/);
    await expect(page.locator(".label", { hasText: "boxcutter" })).toHaveAttribute("data-sub", "business");
    expect(await layoutProblems(page, 402, 714)).toEqual([]);
    expect(problems).toEqual([]);
  });

  test("a long or odd purpose stays on one line, on screen and clear of the others", async ({ page }) => {
    const problems = await openLanding(page, { purposes: { boxcutter: "a very long purpose word", "money-crew": "<b>money</b>" } });
    await expect(page.locator(".label", { hasText: "money crew" })).toHaveAttribute("data-sub", "<b>money</b>");
    await expect(page.locator(".label b")).toHaveCount(0);
    expect(await layoutProblems(page, 402, 714)).toEqual([]);
    expect(problems).toEqual([]);
  });
});

test.describe("glow means waiting on Keani, nothing else", () => {
  test.use({ viewport: { width: 402, height: 714 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });

  const textGlow = (page: Page, selector: string, text: string) => page.locator(selector, { hasText: new RegExp(`^${text}$`) }).evaluate((label) => getComputedStyle(label).textShadow);

  test("a waiting project and a waiting crew member glow amber; the rest don't glow", async ({ page }) => {
    const problems = await openLanding(page, { waiting: "money-crew", asking: ["sora"] });
    await expect(page.locator(".label", { hasText: "money crew" })).toHaveClass(/waiting/);
    await expect(page.locator(".label", { hasText: "boxcutter" })).not.toHaveClass(/waiting/);
    await expect(page.locator(".tag[data-agent]", { hasText: /^Sora$/ })).toHaveClass(/waiting/);
    await expect(page.locator(".tag[data-agent]", { hasText: /^Hexx$/ })).not.toHaveClass(/waiting/);
    expect(await textGlow(page, ".label", "money crew")).toMatch(AMBER);
    expect(await textGlow(page, ".tag[data-agent]", "Sora")).toMatch(AMBER);
    expect(await textGlow(page, ".label", "boxcutter")).not.toMatch(AMBER);
    expect(await textGlow(page, ".tag[data-agent]", "Hexx")).not.toMatch(AMBER);
    expect(await textGlow(page, ".hall-tag", "Hall")).not.toMatch(AMBER);
    const glowing = (await drawnBoxes(page)).filter((thing) => thing.glowing).map((thing) => thing.name).sort();
    expect(glowing, "the 3D glow is on for exactly the waiting ones").toEqual(["Sora", "money crew"]);
    expect(problems).toEqual([]);
  });

  test("nobody waiting: nothing glows", async ({ page }) => {
    await openLanding(page, { waiting: "nobody" });
    await expect(page.locator(".waiting")).toHaveCount(0);
    expect((await drawnBoxes(page)).filter((thing) => thing.glowing).map((thing) => thing.name)).toEqual([]);
  });
});

test.describe("a crew member on a job", () => {
  test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });

  test("shows a small cool word under their name, not amber, and still fits", async ({ page }) => {
    const problems = await openLanding(page, { working: "hexx" });
    const hexx = page.locator(".tag[data-agent]", { hasText: /^Hexx$/ });
    await expect(hexx).toHaveAttribute("data-sub", "building");
    await expect(hexx).not.toHaveClass(/waiting/);
    const word = await hexx.evaluate((label) => {
      const after = getComputedStyle(label, "::after");
      return { content: after.content, color: after.color };
    });
    expect(word.content).toBe('"building"');
    expect(word.color).not.toMatch(AMBER);
    await expect(page.locator(".tag[data-agent][data-sub]")).toHaveCount(1);
    await settle(page);
    expect(await layoutProblems(page, 375, 667)).toEqual([]);
    expect((await tapWhereItStands(page, "Hexx")).opened).toBe("Hexx");
    expect(problems).toEqual([]);
  });
});

test.describe("breaking it", () => {
  test.use({ viewport: { width: 402, height: 714 }, isMobile: true, hasTouch: true });
  test.setTimeout(180_000);

  test("rapid taps between swipes open one real thing at most and throw nothing", async ({ page }) => {
    const problems = await openLanding(page, { moving: true });
    // Measured once: an open panel fades the names, so aim where the front piece stood.
    const front = await frontProject(page);
    const spot = { x: (front.left + front.right) / 2, y: front.top - 20 };
    for (let round = 0; round < 6; round += 1) {
      await drag(page, 120, spot.y, round % 2 === 0 ? 140 : -140, 3);
      await page.mouse.click(spot.x, spot.y);
      await page.mouse.click(spot.x + 30, spot.y - 10);
    }
    if (await page.locator("#focus").isVisible()) {
      const opened = (await page.locator("#focus-name").textContent()) ?? "";
      expect([...Object.keys(PURPOSES), ...CREW, "Hall"], "the panel names something real").toContain(opened);
      await page.keyboard.press("Escape");
      await expect(page.locator("#focus")).toBeHidden();
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await settle(page);
    expect.soft(await layoutProblems(page, 402, 714)).toEqual([]);
    expect.soft((await shownNames(page)).filter((name) => name.kind === "project"), "every project name back after closing").toHaveLength(3);
    expect(problems).toEqual([]);
  });

  test("tapping the Hall mid-turn still opens the Hall", async ({ page }) => {
    const problems = await openLanding(page, { moving: true });
    const hall = await hallName(page);
    await drag(page, 100, hall.top - 30, 200, 4);
    await page.mouse.click((hall.left + hall.right) / 2, hall.top - 16);
    await expect(page.locator("#focus-name")).toHaveText("Hall");
    await page.keyboard.press("Escape");
    await drag(page, 300, hall.top - 30, -200, 4);
    await page.locator(".hall-tag").click();
    await expect(page.locator("#focus-name")).toHaveText("Hall");
    expect(problems).toEqual([]);
  });

  test("resizing mid-motion lands with everything on screen and apart", async ({ page }) => {
    const problems = await openLanding(page, { moving: true });
    const front = await frontProject(page);
    await drag(page, 100, front.top - 20, 220, 4);
    await page.setViewportSize({ width: 852, height: 393 });
    await page.waitForTimeout(200);
    await page.setViewportSize({ width: 1440, height: 900 });
    const hall = await hallName(page);
    await drag(page, 500, hall.top - 30, 300, 4);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await settle(page);
    expect.soft(await layoutProblems(page, 375, 667)).toEqual([]);
    expect.soft((await shownNames(page)).filter((name) => name.kind === "crew"), "whole crew still named").toHaveLength(CREW.length);
    expect(problems).toEqual([]);
  });

  test("with reduced motion every name and 3D thing holds still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openLanding(page);
    const placed = async () => JSON.stringify([(await shownNames(page)).map((name) => [name.text, px(name.left), px(name.top)]), (await drawnBoxes(page)).map((thing) => [thing.name, Math.round(thing.left), Math.round(thing.top)])]);
    const before = await placed();
    await page.waitForTimeout(2000);
    expect(await placed()).toBe(before);
  });
});

test.describe("turning the phone", () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  test.setTimeout(180_000);

  test("portrait to landscape and back keeps every name on screen and throws nothing", async ({ page }) => {
    const problems = await openLanding(page);
    await page.setViewportSize({ width: 852, height: 393 });
    await settle(page);
    await shoot(page, "landscape");
    expect.soft(await layoutProblems(page, 852, 393), "in landscape").toEqual([]);
    await page.setViewportSize({ width: 393, height: 852 });
    await settle(page);
    expect.soft(await layoutProblems(page, 393, 852), "back in portrait").toEqual([]);
    await page.locator(".hall-tag").click();
    await expect(page.locator("#focus-name")).toHaveText("Hall");
    expect(problems).toEqual([]);
  });
});
