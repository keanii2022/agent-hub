import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { layoutProblems, PAGE, settle, shownNames } from "./stage-kit";

// Small phones: names that never touch, an earnings line you can read whole, nothing of ours over a lifted panel,
// and a Home Screen app that fills the screen. SMALL_SHOTS=<folder> saves pictures.

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());
test.use({ ...iPhone15 });

const SCREENS = [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 393, height: 852 }];
const PROJECTS = [["big-bro-pager", "portfolio"], ["demo-day", "portfolio"], ["boxcutter", "business"], ["money-crew", "money"], ["content-pipeline", "portfolio"], ["approval-desk", "portfolio"]];

async function openStage(page: Page, screen: { width: number; height: number }, count: number): Promise<void> {
  await page.setViewportSize(screen);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/usage", (route) => route.fulfill({ json: { window: null, week: null } }));
  await page.route("**/api/ring", (route) => route.fulfill({ json: { ring: PROJECTS.slice(0, count).map(([project, purpose]) => ({ project, purpose, object: null, waiting: false })), candidates: [] } }));
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 60_000 });
  await settle(page);
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.SMALL_SHOTS) return;
  await page.waitForTimeout(1500);
  const { width, height } = page.viewportSize()!;
  await page.screenshot({ path: `${process.env.SMALL_SHOTS}/${name}-${width}x${height}.png` });
}

type RingName = { text: string | null; left: number; right: number; top: number; bottom: number; opacity: number };
const ringNames = (page: Page): Promise<RingName[]> =>
  page.locator(".label").evaluateAll((all) =>
    all.map((label) => {
      const words = document.createRange();
      words.selectNodeContents(label);
      const box = words.getBoundingClientRect();
      const sub = (label as HTMLElement).dataset.sub ? 13 : 0;
      return { text: label.textContent, left: box.left, right: box.right, top: box.top, bottom: box.bottom + sub, opacity: Number((label as HTMLElement).style.opacity) };
    }),
  );
/** Two level at the front take turns, so it's the clearer of those standing within a few px of the lowest. */
function frontOpacity(names: RingName[]): number {
  const lowest = Math.max(...names.map((name) => name.top));
  return Math.max(...names.filter((name) => lowest - name.top < 6).map((name) => name.opacity));
}

for (const screen of SCREENS) {
  for (const count of [3, 6]) {
    test(`${screen.width}x${screen.height}, ${count} projects: no name touches another through a whole turn, and the front one stays`, async ({ page }) => {
      test.setTimeout(180_000);
      await openStage(page, screen, count);
      await shoot(page, `names-${count}`);
      expect((await layoutProblems(page, screen.width, screen.height)).filter((line) => !line.includes("apart"))).toEqual([]);
      // Held by a finger, or the ring eases onto the nearest seat before it can be looked at.
      await page.mouse.move(screen.width / 2, screen.height - 70);
      await page.mouse.down();
      await page.mouse.move(screen.width / 2 + 30, screen.height - 70, { steps: 3 });
      const steps = 12 * count;
      for (let step = 1; step <= steps; step += 1) {
        const before = await page.locator(".label").first().getAttribute("style");
        await page.evaluate((spin) => (window as unknown as { __stage: { spin: (turned: number) => void } }).__stage.spin(spin), (step / steps) * Math.PI * 2);
        await expect.poll(() => page.locator(".label").first().getAttribute("style"), { intervals: [60] }).not.toBe(before);
        let names = await ringNames(page);
        // Handing the front over is a fade out and a fade in, so it gets those two draws before it must be readable.
        if (frontOpacity(names) <= 0.9) {
          await page.waitForTimeout(800);
          names = await ringNames(page);
        }
        expect.soft(frontOpacity(names), `the name in front at step ${step}`).toBeGreaterThan(0.9);
        const seen = names.filter((name) => name.opacity > 0);
        for (const [index, a] of seen.entries()) {
          for (const b of seen.slice(index + 1)) {
            const gap = Math.max(Math.max(a.left, b.left) - Math.min(a.right, b.right), Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));
            expect.soft(gap, `${a.text} and ${b.text} at step ${step}`).toBeGreaterThan(2);
          }
        }
      }
    });
  }
}

test("320x568: the crew stands on the stage, and every name takes its own tap", async ({ page }) => {
  for (const count of [3, 6]) {
    await page.unrouteAll();
    await openStage(page, SCREENS[0], count);
    const bodies = await page.evaluate(() => (window as unknown as { __stage: { boxes: () => { kind: string; top: number; bottom: number }[] } }).__stage.boxes().filter((box) => box.kind === "member").map((box) => box.bottom - box.top));
    expect(Math.min(...bodies)).toBeGreaterThan(12);
    const missed = await page.locator(".tag, .label:not(.quiet)").evaluateAll((all) =>
      all.filter((label) => {
        const box = label.getBoundingClientRect();
        return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) !== label;
      }).map((label) => {
        const box = label.getBoundingClientRect();
        const over = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return `${label.textContent} is under ${over?.textContent?.slice(0, 20) || over?.id}`;
      }),
    );
    expect(missed, `${count} projects`).toEqual([]);
    expect((await shownNames(page)).filter((name) => name.kind !== "project")).toHaveLength(12);
  }
});

test("names fade as the ring turns, never blink: at 60 frames a second no name jumps while it's near another", async ({ page }) => {
  await page.goto(`${hub.origin}${PAGE}`);
  const worst = await page.evaluate(async () => {
    const { partNames } = await import("/phone/versions/stage/crew-ring.js" as string);
    let now = 1000;
    performance.now = () => now;
    const count = 6;
    const pieces = Array.from({ length: count }, (_, seat) => ({ seat, nameBox: { left: 0, right: 0, top: 0, bottom: 0 }, nameDepth: 0, nameRoom: 1, nameBlocked: false }));
    let jump = 0;
    let touching = 0;
    let flips = 0;
    let unread = 0;
    let longest = 0;
    const last = pieces.map(() => 1);
    const heading = pieces.map(() => 0);
    for (let frame = 0; frame < 60 * 20; frame += 1) {
      now += 1000 / 60;
      for (const piece of pieces) {
        // A slow turn with a little sway in it, as on the stage: sway is what would make a name flicker on an edge.
        const angle = (piece.seat / count) * Math.PI * 2 + frame * 0.0052 + Math.sin(frame / 9) * 0.004;
        const x = 160 + Math.sin(angle) * 90;
        const y = 400 + Math.cos(angle) * 45;
        Object.assign(piece.nameBox, { left: x - 50, right: x + 50, top: y, bottom: y + 31 });
        piece.nameDepth = (Math.cos(angle) + 1) / 2;
      }
      partNames(pieces, false);
      const nearest = Math.max(...pieces.map((piece) => piece.nameDepth));
      unread = pieces.some((piece) => nearest - piece.nameDepth < 0.03 && piece.nameRoom > 0.9) ? 0 : unread + 1;
      longest = Math.max(longest, unread);
      pieces.forEach((piece, index) => {
        const change = piece.nameRoom - last[index];
        if (frame > 30) jump = Math.max(jump, Math.abs(change));
        if (change !== 0 && Math.sign(change) !== heading[index]) {
          heading[index] = Math.sign(change);
          flips += 1;
        }
        last[index] = piece.nameRoom;
        for (const other of pieces.slice(index + 1)) {
          const [a, b] = [piece.nameBox, other.nameBox];
          if (piece.nameRoom > 0 && other.nameRoom > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) touching += 1;
        }
      });
    }
    return { jump, touching, flips, longest };
  });
  expect(worst.touching).toBe(0);
  expect(worst.jump).toBeLessThan(0.35);
  // Handing the front over takes one fade out and one in (250ms each).
  expect(worst.longest).toBeLessThan(36);
  // One turn: each of the six goes out and comes back a handful of times at most.
  expect(worst.flips).toBeLessThan(6 * 8);
});

for (const screen of SCREENS) {
  test(`${screen.width}x${screen.height}: a project's earnings are all on screen, nothing to scroll`, async ({ page }) => {
    await page.route("**/api/ring/money-crew", async (route) => {
      const real = await (await route.fetch()).json();
      await route.fulfill({ json: { ...real, project: "money-crew", happening: "Benjamin: Priced the starter kit at $24.", needs: [{ kind: "question", words: "Pick a price for the starter kit", open: "#" }], crew: [{ agent: "benjamin", now: true }, { agent: "sora", now: false }], earnings: { sales: 12480.5, profit: 9310.25 }, talk: true } });
    });
    await openStage(page, screen, 4);
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".label")].find((label) => label.textContent === "money crew")!.click());
    const earned = page.locator("#focus .earned");
    await expect(earned).toHaveText("$12,480.50 in sales · $9,310.25 profit");
    await page.waitForTimeout(900);
    await shoot(page, "room-earnings");
    const cut = await earned.evaluate((line) => {
      const box = line.getBoundingClientRect();
      const clips: string[] = [];
      for (let at = line.parentElement; at !== null; at = at.parentElement) {
        const outer = at.getBoundingClientRect();
        if (getComputedStyle(at).overflowY !== "visible" && (box.top < outer.top || box.bottom > outer.bottom || box.right > outer.right)) clips.push(at.className);
        if (at.classList.contains("room-status")) clips.push("inside the part that scrolls");
      }
      return clips;
    });
    expect(cut).toEqual([]);
    expect(await earned.evaluate((line) => line.scrollWidth - line.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.locator("#focus .say-field")).toBeInViewport({ ratio: 1 });
    // What needs Keani still comes first and shows without a scroll.
    await expect(page.locator("#focus .need")).toBeInViewport({ ratio: 1 });
  });
}

/** Playwright has no on-screen keyboard: shrink the visible part of the page the way iOS does. */
async function keyboard(page: Page, height: number): Promise<void> {
  await page.evaluate((tall) => {
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: () => window.innerHeight - tall });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, height);
}

for (const screen of SCREENS) {
  test(`${screen.width}x${screen.height}: with the keyboard up the corner buttons get off the lifted panel, and come back after`, async ({ page }) => {
    await openStage(page, screen, 3);
    const corner = page.locator("#fix-open, #usage-open");
    await expect(corner).toHaveCount(2);
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".label")].find((label) => label.textContent === "boxcutter")!.click());
    const field = page.locator("#focus .say-field");
    await field.click();
    await keyboard(page, screen.height < 600 ? 253 : 336);
    await expect(page.locator("#focus")).toHaveClass(/typing/);
    for (const button of await corner.all()) await expect(button).toBeHidden();
    await expect(field).toBeFocused();
    await page.waitForTimeout(400);
    await shoot(page, "typing");
    await field.blur();
    await keyboard(page, 0);
    for (const button of await corner.all()) await expect(button).toBeVisible();
    // The fix chat types under these buttons, not over them: they stay.
    await page.locator("#fix-open").click();
    await page.locator(".fix-chat .fix-field").first().click();
    await keyboard(page, 253);
    await expect(page.locator("#fix-open")).toBeVisible();
  });
}

test("as a Home Screen app the page is a full screen tall, so iOS gives it the whole screen; in a browser tab it's left alone", async ({ page }) => {
  await page.goto(`${hub.origin}${PAGE}`);
  // The black strip itself only shows on iOS, so this holds the rule that removes it.
  const rules = await page.evaluate(() =>
    [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule && rule.conditionText.includes("display-mode: standalone")).flatMap((rule) => [...rule.cssRules].map((each) => each.cssText)),
  );
  expect(rules).toEqual(["html { min-height: 100vh; }"]);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).minHeight)).not.toBe("100vh");
});

for (const screen of SCREENS) {
  test(`${screen.width}x${screen.height}: an unpaired phone is told so in plain words, with no computer command`, async ({ page }) => {
    await page.setViewportSize(screen);
    await page.goto(`${hub.origin}${PAGE}`);
    await expect(page.locator("#gate-words")).toHaveText("This phone isn't paired yet. Open the pair link your Mac shows.");
    await expect(page.locator("#gate-go")).toBeVisible();
    await shoot(page, "unpaired");
  });
}
