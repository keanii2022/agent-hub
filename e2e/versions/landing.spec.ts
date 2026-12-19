import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { bootHub, REPO, type BootedHub } from "../break-phone/boot";

// The 3D home's first view, nothing tapped yet, on phones, a tablet and a Mac: every name readable,
// on screen, clear of the others and of the top buttons and hint; every person, the hall's table and
// every project opens by tapping where it stands; a swipe turns the rings; nothing breaks on rotate.
// Serves GLBs from OBJECT_GLBS=<folder> (or models them with Blender first). LANDING_SHOTS=<folder> saves screenshots.

const PAGE = "/phone/versions/stage/index.html";
const RING = ["boxcutter", "money-crew", "content-pipeline"];
const MANY = ["demo-day", "big-bro-pager", "approval-desk", "portfolio-site", "kids-classes"];
const BLENDER = process.env.BLENDER ?? "/opt/homebrew/bin/blender";
/** Apple's smallest comfortable tap target. */
const TAP_PX = 44;
/** Two names closer than this read as one cramped clump. */
const GAP_PX = 8;
/** The names should spread over at least this share of the room between the top buttons and the hint. */
const SPREAD = 0.45;

const SIZES = [
  { name: "phone 375x667", width: 375, height: 667, touch: true },
  // iPhone Pro and Pro Max in Safari, with its own bars taking the rest.
  { name: "phone 402x714", width: 402, height: 714, touch: true },
  { name: "phone 430x740", width: 430, height: 740, touch: true },
  { name: "phone 393x852", width: 393, height: 852, touch: true },
  { name: "phone 430x932", width: 430, height: 932, touch: true },
  { name: "tablet 820x1180", width: 820, height: 1180, touch: true },
  { name: "mac 1440x900", width: 1440, height: 900, touch: false },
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

type RingEntry = { project: string; object: string | null; waiting?: boolean };
type Options = { extra?: string[]; waiting?: string };

/** Opens the landing screen held still, with the real GLBs and optionally a bigger or waiting ring; returns what went wrong. */
async function openLanding(page: Page, { extra = [], waiting }: Options = {}): Promise<string[]> {
  const problems: string[] = [];
  if (models !== "") {
    await page.route("**/api/objects/*.glb", (route) => {
      const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
      return route.fulfill({ body: readFileSync(join(models, name)), contentType: "model/gltf-binary" });
    });
    await page.route("**/api/crew-bodies", async (route) => {
      const answer = await (await route.fetch()).json();
      return route.fulfill({ json: { ...answer, hall: "/api/objects/hall.glb" } });
    });
  }
  await page.route("**/api/ring", async (route) => {
    const answer = await (await route.fetch()).json();
    const ring: RingEntry[] = answer.ring.map((entry: RingEntry) => ({ ...entry, object: models !== "" && RING.includes(entry.project) ? `/api/objects/${entry.project}.glb` : entry.object }));
    for (const project of extra) ring.push({ project, object: null, waiting: false });
    if (waiting !== undefined) for (const entry of ring) entry.waiting = entry.project === waiting;
    return route.fulfill({ json: { ...answer, ring } });
  });
  await page.goto(hub.pairLink);
  await expect(page.locator(".house").first()).toBeVisible();
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${message.text()} ${message.location().url}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator(".label")).toHaveCount(RING.length + extra.length);
  await expect(page.locator(".tag:not(.hall-tag)")).toHaveCount(10);
  await settle(page);
  return problems;
}

type Name = { text: string; kind: "project" | "crew" | "hall"; left: number; right: number; top: number; bottom: number; tapWide: number; tapTall: number };

/** Every name you can see right now (faded-out back-of-ring names don't count): its words as drawn, and the size of its tap box. */
function shownNames(page: Page): Promise<Name[]> {
  return page.locator(".label, .tag").evaluateAll((all) =>
    all
      .filter((label) => !label.classList.contains("quiet") && Number(getComputedStyle(label).opacity) >= 0.2)
      .map((label) => {
        const tap = label.getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(label);
        const box = words.getBoundingClientRect();
        const kind = label.classList.contains("label") ? "project" : label.classList.contains("hall-tag") ? "hall" : "crew";
        return { text: (label.textContent ?? "").trim(), kind, left: box.left, right: box.right, top: box.top, bottom: box.bottom, tapWide: tap.width, tapTall: tap.height } as Name;
      }),
  );
}

/** Waits until the names stop moving (two reads in a row agree to the pixel). */
async function settle(page: Page): Promise<void> {
  let last = "";
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(600);
        const now = JSON.stringify((await shownNames(page)).map((name) => [name.text, Math.round(name.left), Math.round(name.top)]));
        const still = now === last && now !== "[]";
        last = now;
        return still;
      },
      { timeout: 20_000, intervals: [0] },
    )
    .toBe(true);
}

const px = (value: number) => Math.round(value * 10) / 10;

/** The bottom of the top buttons and the top of the hint: names must sit between them. */
async function roomOf(page: Page): Promise<{ topBottom: number; hintTop: number }> {
  const topBottom = Math.max(...(await page.locator("header.top .pill").evaluateAll((all) => all.map((pill) => pill.getBoundingClientRect().bottom))));
  const hint = page.locator("#hint");
  const hintShown = (await hint.isVisible()) && Number(await hint.evaluate((node) => getComputedStyle(node).opacity)) > 0.05;
  const hintTop = hintShown ? (await hint.boundingBox())!.y : Number.POSITIVE_INFINITY;
  return { topBottom, hintTop };
}

/** Everything wrong with where the names sit, one readable line each. */
async function layoutProblems(page: Page, width: number, height: number): Promise<string[]> {
  const names = await shownNames(page);
  const { topBottom, hintTop } = await roomOf(page);
  const found: string[] = [];
  for (const name of names) {
    if (name.left < 0) found.push(`"${name.text}" runs ${px(-name.left)}px off the left`);
    if (name.right > width) found.push(`"${name.text}" runs ${px(name.right - width)}px off the right`);
    if (name.top < 0) found.push(`"${name.text}" runs ${px(-name.top)}px off the top`);
    if (name.bottom > height) found.push(`"${name.text}" runs ${px(name.bottom - height)}px off the bottom`);
    if (name.top < topBottom && name.bottom > 0) found.push(`"${name.text}" sits ${px(topBottom - name.top)}px under the top buttons`);
    if (name.bottom > hintTop && name.top < height) found.push(`"${name.text}" sits ${px(name.bottom - hintTop)}px over the hint`);
  }
  for (let one = 0; one < names.length; one += 1) {
    for (let other = one + 1; other < names.length; other += 1) {
      const a = names[one];
      const b = names[other];
      const across = Math.max(a.left, b.left) - Math.min(a.right, b.right);
      const down = Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
      const gap = Math.max(across, down);
      if (gap < 0) found.push(`"${a.text}" and "${b.text}" overlap by ${px(Math.min(-across, -down))}px`);
      else if (gap < GAP_PX) found.push(`"${a.text}" and "${b.text}" only ${px(gap)}px apart (want ${GAP_PX})`);
    }
  }
  return found;
}

/**
 * Taps the 3D thing a name belongs to, where it stands: straight above its name, walking up until
 * something opens. Returns what opened ("" if nothing did) and where the tap landed.
 */
async function tapAbove(page: Page, text: string): Promise<{ opened: string; at: string }> {
  const name = (await shownNames(page)).find((each) => each.text === text);
  if (name === undefined) return { opened: "(name not shown)", at: "" };
  const x = (name.left + name.right) / 2;
  for (const rise of [12, 24, 38, 55, 75, 100, 130, 165]) {
    const y = name.top - rise;
    if (y < 0) break;
    await page.mouse.click(x, y);
    if (!(await page.locator("#focus").isHidden())) {
      const opened = (await page.locator("#focus-name").textContent()) ?? "";
      await page.keyboard.press("Escape");
      await expect(page.locator("#focus")).toBeHidden();
      await settle(page);
      return { opened, at: `${px(x)},${px(y)}` };
    }
  }
  return { opened: "", at: `${px(x)},${px(name.top)}` };
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.LANDING_SHOTS) return;
  mkdirSync(process.env.LANDING_SHOTS, { recursive: true });
  await page.screenshot({ path: join(process.env.LANDING_SHOTS, `${name}.png`) });
}

for (const size of SIZES) {
  test.describe(`on ${size.name}`, () => {
    // Held still so the names can be measured; the swipe test turns the rings by hand.
    test.use({ viewport: { width: size.width, height: size.height }, isMobile: size.touch && size.width < 800, hasTouch: size.touch, reducedMotion: "reduce" });
    test.setTimeout(180_000);

    test("every name is on screen, clear of the others, the top buttons and the hint, and nothing broke", async ({ page }) => {
      const problems = await openLanding(page);
      await shoot(page, `${size.name}-landing`);
      const names = await shownNames(page);
      expect(names.filter((name) => name.kind === "project").map((name) => name.text).sort()).toEqual(["boxcutter", "content pipeline", "money crew"]);
      expect(names.some((name) => name.kind === "hall")).toBe(true);
      const crewNamed = names.filter((name) => name.kind === "crew").length;
      expect.soft(crewNamed, `only ${crewNamed} of 10 crew have a name showing`).toBeGreaterThanOrEqual(5);
      expect(await layoutProblems(page, size.width, size.height)).toEqual([]);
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

    test("tapping each person, the hall's table and each project where it stands opens that one", async ({ page }) => {
      test.skip(models === "", "no GLBs: set OBJECT_GLBS or install Blender");
      const problems = await openLanding(page);
      const wrong: string[] = [];
      for (const name of await shownNames(page)) {
        const { opened, at } = await tapAbove(page, name.text);
        if (opened !== name.text) wrong.push(`tap over "${name.text}" at ${at} opened ${opened === "" ? "nothing" : `"${opened}"`}`);
      }
      expect(wrong).toEqual([]);
      expect(problems).toEqual([]);
    });

    test("a swipe turns each ring, and a tap still lands right after", async ({ page }) => {
      const problems = await openLanding(page);
      const where = async (kind: Name["kind"]) => new Map((await shownNames(page)).filter((name) => name.kind === kind).map((name) => [name.text, name.left]));
      const swipe = async (x: number, y: number) => {
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let step = 1; step <= 8; step += 1) await page.mouse.move(x + (size.width * 0.35 * step) / 8, y);
        await page.mouse.up();
        await settle(page);
      };
      const moved = (before: Map<string, number>, after: Map<string, number>) => [...before].some(([text, left]) => !after.has(text) || Math.abs((after.get(text) ?? 0) - left) > 20);

      const projectsBefore = await where("project");
      const front = (await shownNames(page)).filter((name) => name.kind === "project").sort((a, b) => b.top - a.top)[0];
      await swipe(size.width * 0.3, front.top - 20);
      expect(await page.locator("#focus").isHidden(), "the swipe opened something").toBe(true);
      expect(moved(projectsBefore, await where("project")), "the project ring didn't turn").toBe(true);

      const crewBefore = await where("crew");
      const crewName = (await shownNames(page)).filter((name) => name.kind === "crew").sort((a, b) => a.top - b.top)[0];
      await swipe(size.width * 0.3, crewName.top - 30);
      expect(await page.locator("#focus").isHidden(), "the swipe opened something").toBe(true);
      expect(moved(crewBefore, await where("crew")), "the crew ring didn't turn").toBe(true);

      expect(await layoutProblems(page, size.width, size.height)).toEqual([]);
      if (models !== "") {
        const nowFront = (await shownNames(page)).filter((name) => name.kind === "project").sort((a, b) => b.top - a.top)[0];
        expect((await tapAbove(page, nowFront.text)).opened).toBe(nowFront.text);
      }
      await page.locator(".label").first().click();
      await expect(page.locator("#focus-name")).toHaveText((await page.locator(".label").first().textContent()) ?? "");
      expect(problems).toEqual([]);
    });

    test("eight projects on the ring still fit, apart and on screen", async ({ page }) => {
      const problems = await openLanding(page, { extra: MANY });
      await shoot(page, `${size.name}-eight`);
      const shown = (await shownNames(page)).filter((name) => name.kind === "project").map((name) => name.text);
      expect(shown.length, `only ${shown.length} of 8 project names show`).toBe(8);
      expect(await layoutProblems(page, size.width, size.height)).toEqual([]);
      expect(problems).toEqual([]);
    });
  });
}

test.describe("a project waiting on Keani", () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });

  test("is marked so it stands out from the rest", async ({ page }) => {
    const problems = await openLanding(page, { waiting: "money-crew" });
    const waiting = page.locator(".label", { hasText: "money crew" });
    const calm = page.locator(".label", { hasText: "boxcutter" });
    await expect(waiting).toHaveClass(/waiting/);
    await expect(calm).not.toHaveClass(/waiting/);
    const mark = await waiting.evaluate((label) => {
      const dot = getComputedStyle(label, "::before");
      return { content: dot.content, width: parseFloat(dot.width), color: getComputedStyle(label).color };
    });
    expect(mark.content).not.toBe("none");
    expect(mark.width).toBeGreaterThan(0);
    expect(mark.color).not.toBe(await calm.evaluate((label) => getComputedStyle(label).color));
    expect(problems).toEqual([]);
  });
});

test.describe("turning the phone", () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  test.setTimeout(180_000);

  test("portrait to landscape and back keeps every name on screen and throws nothing", async ({ page }) => {
    const problems = await openLanding(page);
    const offscreen = async (width: number, height: number) => (await layoutProblems(page, width, height)).filter((line) => /off the|under the top|over the hint/.test(line));
    await page.setViewportSize({ width: 852, height: 393 });
    await settle(page);
    await shoot(page, "landscape");
    expect(await offscreen(852, 393), "in landscape").toEqual([]);
    await page.setViewportSize({ width: 393, height: 852 });
    await settle(page);
    expect(await offscreen(393, 852), "back in portrait").toEqual([]);
    await page.locator(".label").first().click();
    await expect(page.locator("#focus")).toBeVisible();
    expect(problems).toEqual([]);
  });
});
