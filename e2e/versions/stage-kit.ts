import { expect, type Page } from "@playwright/test";

// Shared measuring for the 3D home's specs (landing, crew, stage, hall, objects): what's drawn where,
// and whether any of it sits on anything else. Step 167: the crew stands round the Hall building.

export const PAGE = "/phone/versions/stage/index.html";
export const RING = ["boxcutter", "money-crew", "content-pipeline"];
export const CREW = ["Benjamin", "Big Bro", "C", "Hexx", "Jig", "Mars", "Maya", "Mello", "Neo", "Sora"];
/** What each starting project is for, as ring data says (lib/hub/ring.ts). */
export const PURPOSES: Record<string, string> = { boxcutter: "business", "money crew": "money", "content pipeline": "portfolio" };
/** Apple's smallest comfortable tap target. */
export const TAP_PX = 44;
/** Two names closer than this read as one cramped clump. */
export const GAP_PX = 8;
/** The waiting glow's colour family (stage.css: rgba(255, 170, 80, …)). */
export const AMBER = /255,\s*170,\s*80/;

export type Kind = "project" | "crew" | "hall" | "classroom";
export type Name = { text: string; sub: string; kind: Kind; left: number; right: number; top: number; bottom: number; tapWide: number; tapTall: number; wordsTall: number; opacity: number };

/**
 * Every name you can see right now (faded-out ones don't count): the words as drawn, plus the small
 * second line under it (a project's purpose, what someone's doing), and the size of its tap box.
 */
export function shownNames(page: Page): Promise<Name[]> {
  return page.locator(".label, .tag").evaluateAll((all) => {
    const pen = document.createElement("canvas").getContext("2d")!;
    return all
      .filter((label) => !label.classList.contains("quiet") && !(label as HTMLElement).hidden && Number(getComputedStyle(label).opacity) >= 0.2)
      .map((label) => {
        const tap = label.getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(label);
        const box = words.getBoundingClientRect();
        let { left, right, top, bottom } = box;
        const sub = (label as HTMLElement).dataset.sub ?? "";
        const after = getComputedStyle(label, "::after");
        if (sub !== "" && after.content !== "none" && after.content !== "normal") {
          // The second line is drawn by CSS, so it has no box of its own: measure its letters at its font.
          const scale = (label as HTMLElement).offsetWidth > 0 ? tap.width / (label as HTMLElement).offsetWidth : 1;
          pen.font = `${after.fontWeight} ${after.fontSize} ${after.fontFamily}`;
          const spacing = parseFloat(after.letterSpacing) || 0;
          const wide = (pen.measureText(sub.toLowerCase()).width + spacing * sub.length) * scale;
          const subTop = tap.top + (parseFloat(after.top) || tap.height / 2 + 9) * scale;
          const middle = tap.left + tap.width / 2;
          left = Math.min(left, middle - wide / 2);
          right = Math.max(right, middle + wide / 2);
          top = Math.min(top, subTop);
          bottom = Math.max(bottom, subTop + parseFloat(after.fontSize) * scale);
        }
        const kind = label.classList.contains("label") ? "project" : label.classList.contains("hall-tag") ? "hall" : label.classList.contains("classroom-tag") ? "classroom" : "crew";
        return { text: (label.textContent ?? "").trim(), sub, kind, left, right, top, bottom, tapWide: tap.width, tapTall: tap.height, wordsTall: box.height, opacity: Number(getComputedStyle(label).opacity) };
      });
  });
}

/** Waits until the names stop moving (two reads in a row agree to the pixel). */
export async function settle(page: Page): Promise<void> {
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

export const px = (value: number) => Math.round(value * 10) / 10;

/** The bottom of the top buttons and the top of the hint, or of the signed-out line in its place: names must sit between them. */
export async function roomOf(page: Page): Promise<{ topBottom: number; hintTop: number }> {
  const topBottom = Math.max(...(await page.locator("header.top .pill").evaluateAll((all) => all.map((pill) => pill.getBoundingClientRect().bottom))));
  const hint = page.locator("#hint");
  const hintShown = (await hint.isVisible()) && Number(await hint.evaluate((node) => getComputedStyle(node).opacity)) > 0.05;
  const signedOut = page.locator("#signed-out");
  const hintTop = hintShown ? (await hint.boundingBox())!.y : (await signedOut.isVisible()) ? (await signedOut.boundingBox())!.y : Number.POSITIVE_INFINITY;
  return { topBottom, hintTop };
}

type Box = { left: number; right: number; top: number; bottom: number };
const gapOf = (a: Box, b: Box) => Math.max(Math.max(a.left, b.left) - Math.min(a.right, b.right), Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));

/** Everything wrong with where the names sit, one readable line each. */
export async function layoutProblems(page: Page, width: number, height: number): Promise<string[]> {
  const names = await shownNames(page);
  const { topBottom, hintTop } = await roomOf(page);
  const found: string[] = [];
  for (const name of names) {
    const called = name.sub === "" ? name.text : `${name.text} / ${name.sub}`;
    if (name.left < 0) found.push(`"${called}" runs ${px(-name.left)}px off the left`);
    if (name.right > width) found.push(`"${called}" runs ${px(name.right - width)}px off the right`);
    if (name.top < 0) found.push(`"${called}" runs ${px(-name.top)}px off the top`);
    if (name.bottom > height) found.push(`"${called}" runs ${px(name.bottom - height)}px off the bottom`);
    if (name.top < topBottom && name.bottom > 0) found.push(`"${called}" sits ${px(topBottom - name.top)}px under the top buttons`);
    if (name.bottom > hintTop && name.top < height) found.push(`"${called}" sits ${px(name.bottom - hintTop)}px over the hint`);
  }
  for (let one = 0; one < names.length; one += 1) {
    for (let other = one + 1; other < names.length; other += 1) {
      const a = names[one];
      const b = names[other];
      const gap = gapOf(a, b);
      if (gap < 0) found.push(`"${a.text}" and "${b.text}" overlap`);
      else if (gap < GAP_PX) found.push(`"${a.text}" and "${b.text}" only ${px(gap)}px apart (want ${GAP_PX})`);
    }
  }
  return found;
}

/**
 * The stage's test hook (step 167): every drawn 3D thing's box on screen this frame, in CSS pixels.
 * `name` matches the words on its label ("money crew", "Sora", "Hall"); `glowing` is whether its glow is on.
 */
export type Drawn = { kind: "project" | "member" | "hall" | "classroom"; name: string; left: number; right: number; top: number; bottom: number; glowing: boolean };

export async function drawnBoxes(page: Page): Promise<Drawn[]> {
  const hooked = await page.evaluate(() => typeof (window as unknown as { __stage?: { boxes?: unknown } }).__stage?.boxes === "function");
  expect(hooked, "the stage must expose window.__stage.boxes() (step 167 test hook)").toBe(true);
  return page.evaluate(() => (window as unknown as { __stage: { boxes: () => Drawn[] } }).__stage.boxes());
}

const areaOf = (box: Box) => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
const sharedOf = (a: Box, b: Box) => areaOf({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) });
/** People in a loose group may brush shoulders; more than this share of the smaller one covered is one standing on another. */
export const CREW_OVERLAP = 0.25;

/** Everything wrong with where the 3D things sit: off screen, projects touching anything, people on top of each other. */
export async function objectProblems(page: Page, width: number, height: number): Promise<string[]> {
  const drawn = await drawnBoxes(page);
  const found: string[] = [];
  for (const thing of drawn) {
    if (thing.left < 0 || thing.top < 0 || thing.right > width || thing.bottom > height) found.push(`${thing.kind} "${thing.name}" runs off screen (${px(thing.left)},${px(thing.top)} to ${px(thing.right)},${px(thing.bottom)})`);
  }
  for (let one = 0; one < drawn.length; one += 1) {
    for (let other = one + 1; other < drawn.length; other += 1) {
      const a = drawn[one];
      const b = drawn[other];
      const shared = sharedOf(a, b);
      if (shared === 0) continue;
      if (a.kind === "project" || b.kind === "project") found.push(`${a.kind} "${a.name}" and ${b.kind} "${b.name}" overlap`);
      else if (a.kind === "member" && b.kind === "member" && shared / Math.min(areaOf(a), areaOf(b)) > CREW_OVERLAP) found.push(`"${a.name}" and "${b.name}" stand on top of each other (${Math.round((shared / Math.min(areaOf(a), areaOf(b))) * 100)}%)`);
    }
  }
  return found;
}

/** Names that sit on someone else's body (their own is fine: a name hangs off what it names). */
export async function namesOnObjects(page: Page): Promise<string[]> {
  const drawn = await drawnBoxes(page);
  const found: string[] = [];
  for (const name of await shownNames(page)) {
    for (const thing of drawn) {
      if (thing.name === name.text) continue;
      // The crew stands in front of the Hall on purpose; a name over the Hall's wall still reads.
      if (thing.kind === "hall") continue;
      if (sharedOf(name, thing) > 0) found.push(`name "${name.text}" sits on ${thing.kind} "${thing.name}"`);
    }
  }
  return found;
}

/**
 * Taps the 3D thing a name belongs to, where it stands: straight above its name walking up, then below,
 * until something opens. Returns what opened ("" if nothing did) and where the tap landed.
 */
export async function tapWhereItStands(page: Page, text: string): Promise<{ opened: string; at: string }> {
  const name = (await shownNames(page)).find((each) => each.text === text);
  if (name === undefined) return { opened: "(name not shown)", at: "" };
  const x = (name.left + name.right) / 2;
  const tries = [...[12, 24, 38, 55, 75, 100, 130, 165].map((rise) => name.top - rise), ...[12, 30, 55].map((drop) => name.bottom + drop)];
  for (const y of tries) {
    if (y < 0 || y > (page.viewportSize()?.height ?? 0)) continue;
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

/** Collects page errors, console errors and failed requests from here on. */
export function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${message.text()} ${message.location().url}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  return problems;
}
