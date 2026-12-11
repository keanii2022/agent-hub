import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, iPhone15Landscape, iPhoneSE, type BootedHub } from "./boot";
import { agentSaid, expectNoSidewaysOverflow, house, mockHub, readOf } from "./mocked";

// Step 61b: the phone page's layout on small, sideways and zoomed screens,
// with a busy chat (a truncated request, a pinned link, chips, Resume).
// Chromium has no notch, so safe-area insets are checked in
// tests/widget/break-phone/phone-css.test.ts instead.

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
});
test.afterAll(async () => hub?.close());

const BUSY = readOf("busy", {
  turns: [{ who: "you", text: "what's left?" }, agentSaid("Two steps:\n- **61b** break the page\n- `62` ship it")],
  approvals: [{ id: "r1", words: "Hexx wants to run npm test -- --reporter=line --run something/quite/long/here…", truncated: true }],
  pinned: "https://quiet-river-maple-stone.trycloudflare.com",
  resumable: true,
});

const PLAIN = readOf("plain", { turns: [{ who: "you", text: "hi" }, agentSaid("Hey. What's next?")] });

async function openBusyChat(page: Page): Promise<void> {
  await mockHub(page, [house("busy"), house("plain"), house("needy", "needs-you"), house("making", "working")], { busy: BUSY, plain: PLAIN }, (path) => (path.includes("/approvals/") ? { id: "r1", fullWords: "Hexx wants to run npm test\n".repeat(30) } : { sent: true }));
  await page.goto(`${hub.origin}/#busy`);
  await expect(page.locator(".approval")).toBeVisible();
  await expect(page.locator(".turn")).toHaveCount(2);
}

async function smallButtons(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>("main:not([hidden]) button")]
      .filter((button) => button.offsetParent !== null)
      .map((button) => ({ name: button.getAttribute("aria-label") ?? button.textContent ?? "", box: button.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 44 || box.height < 44)
      .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`),
  );
}

const SCREENS = [
  { name: "iPhone SE 320x568", use: iPhoneSE, cramped: true },
  { name: "iPhone 15", use: iPhone15, cramped: false },
  { name: "iPhone 15 landscape", use: iPhone15Landscape, cramped: true },
  // Safari's page zoom at 150% lays the page out as if the screen were 1.5x narrower and shorter.
  { name: "iPhone 15 at 150% zoom", use: { ...iPhone15, viewport: { width: 262, height: 439 } }, cramped: true },
];

for (const screen of SCREENS) {
  test.describe(screen.name, () => {
    test.use(screen.use);

    test("the house grid has no sideways overflow and every button is at least 44px", async ({ page }) => {
      await mockHub(page, Array.from({ length: 7 }, (_, at) => house(`house-${at}`, at === 0 ? "needs-you" : "idle")));
      await page.goto(hub.origin);
      await expect(page.locator(".card")).toHaveCount(7);
      await expectNoSidewaysOverflow(page);
      expect(await smallButtons(page)).toEqual([]);
    });

    test("a busy chat has no sideways overflow and every button is at least 44px", async ({ page }) => {
      await openBusyChat(page);
      await expectNoSidewaysOverflow(page);
      expect(await smallButtons(page)).toEqual([]);
      await page.locator(".approval").getByRole("button", { name: "Show the whole request" }).tap();
      await expect(page.locator(".approval pre")).toBeVisible();
      await expectNoSidewaysOverflow(page);
    });

    test("with a request open, Allow, Deny and the composer are all on screen without scrolling the page", async ({ page }) => {
      // Bug: header, status, pin, an opened request (up to 30dvh), quick row and composer never shrink, so on short screens Allow and the composer fall below the fold.
      test.fail(screen.cramped, "short screens push Allow and the composer off screen");
      await openBusyChat(page);
      await page.locator(".approval").getByRole("button", { name: "Show the whole request" }).tap();
      await expect(page.locator(".approval pre")).toBeVisible();
      for (const target of [page.getByRole("button", { name: "Allow" }), page.getByRole("button", { name: "Deny" }), page.locator("#composer")]) {
        await expect(target).toBeInViewport({ ratio: 1 });
      }
    });

    test("with the keyboard up (a viewport 300px shorter), the composer of a plain chat stays on screen", async ({ page }) => {
      // Nit: below about 230px of height the rows that never shrink (header, status, quick asks, composer) no longer fit, so the composer is cut off.
      test.fail(screen.use.viewport.height - 300 < 230, "the fixed rows don't fit in under 230px");
      await openBusyChat(page);
      await page.goto("about:blank");
      await page.goto(`${hub.origin}/#plain`);
      await expect(page.locator(".turn")).toHaveCount(2);
      const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
      await page.locator("#field").focus();
      await page.setViewportSize({ width, height: Math.max(200, height - 300) });
      await expect(page.locator("#field")).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Send", exact: true })).toBeInViewport({ ratio: 1 });
    });
  });
}

test.describe("iPhone 15 accessibility", () => {
  test.use(iPhone15);

  test("every button has a name screen readers can say, glyph-only ones included", async ({ page }) => {
    await openBusyChat(page);
    const nameless = async () =>
      page.evaluate(() =>
        [...document.querySelectorAll("button")]
          .filter((button) => (button.getAttribute("aria-label") ?? "").trim() === "" && (button.textContent ?? "").trim() === "")
          .map((button) => button.outerHTML.slice(0, 80)),
      );
    expect(await nameless()).toEqual([]);
    await page.getByRole("button", { name: "Back to the houses" }).tap();
    await expect(page.locator(".card")).toHaveCount(4);
    expect(await nameless()).toEqual([]);
    await expect(page.locator("#volume")).toHaveAttribute("aria-label", /^Sounds/);
  });

  test("focus order in a chat runs header, chat, request (Deny then Allow), quick asks, composer", async ({ page }) => {
    await openBusyChat(page);
    const order: string[] = [];
    await page.locator("body").focus();
    for (let at = 0; at < 20; at += 1) {
      await page.keyboard.press("Tab");
      const name = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        return element === null || element === document.body ? "" : (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
      });
      if (name === "" || order.includes(name)) break;
      order.push(name);
    }
    const at = (name: string | RegExp) => order.findIndex((each) => (typeof name === "string" ? each === name : name.test(each)));
    expect(at("Back to the houses")).toBe(0);
    expect(at("Deny")).toBeGreaterThan(at(/^Simplify/));
    expect(at("Allow")).toBe(-1);
    expect(at("Message to the crew")).toBeGreaterThan(at("Deny"));
    expect(at("Send")).toBe(at("Message to the crew") + 1);
    expect(at("Stop the reply")).toBe(-1);
  });

  test("reduced motion stops every animation, on the grid and in a working chat", async ({ page }) => {
    await mockHub(page, [house("needy", "needs-you"), house("making", "working")], {
      making: readOf("making", { running: true, answering: { agent: "hexx", display: "Hexx" }, turns: [{ who: "you", text: "go" }] }),
    });
    await page.goto(hub.origin);
    await expect(page.locator(".card")).toHaveCount(2);
    expect(await page.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await page.locator(".card", { hasText: "making" }).tap();
    await expect(page.locator("#said")).toContainText("on it");
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });

  // Bug: every 2s poll rewrites #said (role=status) and #answering (aria-live) with the same words, so VoiceOver can re-read "Hexx is on it..." over and over.
  test.fail("polls with nothing new don't touch the live regions", async ({ page }) => {
    await mockHub(page, [house("making", "working")], {
      making: readOf("making", { running: true, working: "Using Read", answering: { agent: "hexx", display: "Hexx" }, turns: [{ who: "you", text: "go" }] }),
    });
    await page.goto(`${hub.origin}/#making`);
    await expect(page.locator("#said")).toContainText("Hexx is on it (Using Read)");
    await page.evaluate(() => {
      const seen = { count: 0 };
      (window as unknown as { __liveChanges: typeof seen }).__liveChanges = seen;
      const watch = new MutationObserver((changes) => (seen.count += changes.length));
      for (const id of ["said", "answering"]) watch.observe(document.getElementById(id) as HTMLElement, { childList: true, characterData: true, subtree: true });
    });
    await page.waitForTimeout(4500);
    expect(await page.evaluate(() => (window as unknown as { __liveChanges: { count: number } }).__liveChanges.count)).toBe(0);
  });
});
