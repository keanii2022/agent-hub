import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { fromNow, madeUpPost, openPosts, stubPosts, type PhonePost } from "./posts-kit";

// Seeing the posts (step 186): the list, one post up close, and its clip.
let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());
test.use({ ...iPhone15 });
test.beforeEach(() => test.setTimeout(90_000));

// Three seconds of plain orange with a hum, 72 by 90.
const CLIP = Buffer.from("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", "base64");
const LINKEDIN = "https://example.com/linkedin/kettle";

const clipPost = (id: string, over: Record<string, unknown> = {}) => madeUpPost(id, { media: { file: `${id}/clip.webm`, kind: "video", cover: null, hasSound: true }, ...over });
const outPost = (id: string, over: Record<string, unknown> = {}) => {
  const post = madeUpPost(id, { state: "out", goesOut: fromNow(-48), ...over });
  return { ...post, pages: post.pages.map((page) => ({ ...page, link: LINKEDIN as string | null })) };
};
const refOf = (post: PhonePost) => `${post.project}/${post.id}`;
const one = (page: Page) => page.locator(".posts-one");
const row = (page: Page, title: string) => page.locator(".posts-row", { hasText: title });

/** Sends media in pieces, the way the hub does. */
async function sendClip(page: Page, { status = 200 } = {}) {
  const sent = { status, asked: 0 };
  await page.route("**/api/posts/media/**", (route) => {
    sent.asked += 1;
    if (sent.status !== 200) return route.fulfill({ status: sent.status, json: { reason: "Nothing here." } });
    const [, from = "0", to = ""] = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? "") ?? [];
    const end = to === "" ? CLIP.length - 1 : Math.min(Number(to), CLIP.length - 1);
    const headers = { "accept-ranges": "bytes", "content-range": `bytes ${from}-${end}/${CLIP.length}` };
    return route.fulfill({ status: 206, contentType: "video/webm", headers, body: CLIP.subarray(Number(from), end + 1) });
  });
  return sent;
}

/** Reads the posts again now, as the once-a-minute look does. */
const readAgain = (page: Page) =>
  page.evaluate(async () => {
    const address = "/phone/versions/stage/posts-data.js";
    const { readPosts } = await import(address);
    await readPosts().catch(() => {});
  });

type Doors = { ask(words: string): void; changed(post: unknown): void; noteOpened(isOpen: boolean): void };
type FootWindow = Window & { doors: Doors; footPost: unknown };

/** A stand-in for the answers at the bottom, so these tests hold only the parts above them. */
async function stubFoot(page: Page) {
  const body = `export function footOf(post, doors) {
    Object.assign(window, { doors, footPost: post });
    if (post.state === "out") return null;
    const foot = document.createElement("div");
    foot.className = "posts-foot";
    foot.textContent = "Foot for " + post.state + " " + post.version;
    foot.moveAlong = () => false;
    return foot;
  }`;
  await page.route("**/stage/posts-foot.js*", (route) => route.fulfill({ contentType: "text/javascript", body }));
}

test.describe("the list", () => {
  test("puts posts under their headings, the soonest first, and earlier ones newest first", async ({ page }) => {
    await stubPosts(page, [
      madeUpPost("wait", { title: "Kettle" }),
      madeUpPost("change", { title: "Teapot", state: "changing", change: { state: "stuck", who: "Mars", note: "Shorter.", why: "She stopped." } }),
      madeUpPost("late", { title: "Late cup", state: "scheduled", goesOut: fromNow(72) }),
      madeUpPost("soon", { title: "Soon cup", state: "scheduled", goesOut: fromNow(30) }),
      madeUpPost("missed", { title: "Missed", goesOut: fromNow(-24) }),
      outPost("out", { title: "Out" }),
      madeUpPost("pulled", { title: "Pulled one", state: "pulled", goesOut: fromNow(-72) }),
      madeUpPost("failed", { title: "Failed one", state: "failed", goesOut: fromNow(-96) }),
      outPost("old", { title: "Old", goesOut: fromNow(-120) }),
      outPost("oldest", { title: "Oldest", goesOut: fromNow(-144) }),
    ]);
    await openPosts(page, hub);
    await expect(page.locator(".posts-list h4")).toHaveText(["Waiting on you", "Sent back to Mars", "Coming up", "Earlier"]);
    await expect(page.locator(".posts-row strong")).toHaveText(["Kettle", "Teapot", "Soon cup", "Late cup", "Missed", "Out", "Pulled one", "Failed one", "Old"]);
    await expect(row(page, "Kettle")).toContainText("LinkedIn, Facebook, Instagram");
    await expect(row(page, "Teapot")).toContainText("Mars got stuck");
    await expect(row(page, "Missed")).toContainText("Didn't go out");
    await expect(row(page, "Pulled one")).toContainText("Pulled. It didn't go out.");
    await expect(row(page, "Failed one")).toHaveClass(/posts-dark/);
  });

  test("leaves out empty headings, and names the page that turned a post down", async ({ page }) => {
    const post = outPost("cup", { title: "Cup" });
    post.pages[1] = { ...post.pages[1], link: null, problem: "Too long." };
    await stubPosts(page, [post]);
    await openPosts(page, hub);
    await expect(page.locator(".posts-list h4")).toHaveText(["Earlier"]);
    await expect(row(page, "Cup").locator(".posts-bad")).toHaveText(/^Went out .+, not on Facebook$/);
  });

  test("names the page a scheduled post isn't going to", async ({ page }) => {
    const post = madeUpPost("cup", { title: "Cup", state: "scheduled" });
    post.pages[2] = { ...post.pages[2], problem: "It was taken out in Buffer's app." };
    await stubPosts(page, [post]);
    await openPosts(page, hub);
    await expect(row(page, "Cup").locator(".posts-bad")).toHaveText(/, not on Instagram$/);
  });

  test("no posts: says so, and asking Mars types it without sending", async ({ page }) => {
    await stubPosts(page, []);
    await openPosts(page, hub);
    await expect(page.locator(".posts-calm")).toContainText("No posts yet");
    await page.getByRole("button", { name: "Ask Mars for one" }).click();
    await expect(page.getByRole("tab", { name: "Talk" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".tab-page .say-field")).toHaveValue("Can you make a post about ");
  });

  test("BoxCutter doesn't answer: says so, tries again, and keeps the posts it still has", async ({ page }) => {
    const state = await stubPosts(page, []);
    state.unreachable = ["boxcutter"];
    await openPosts(page, hub);
    await expect(page.locator(".posts-calm")).toContainText("Couldn't reach BoxCutter");
    state.posts = [madeUpPost("kettle")];
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".posts-row")).toHaveCount(1);
    await expect(page.locator(".posts-calm")).toContainText("Couldn't reach BoxCutter just now");
    state.unreachable = [];
    await readAgain(page);
    await expect(page.locator(".posts-calm")).toHaveCount(0);
  });

  test("the hub can't be reached: says so instead of saying there are no posts", async ({ page }) => {
    const state = await stubPosts(page, []);
    state.down = true;
    await openPosts(page, hub);
    await expect(page.locator(".posts-calm")).toContainText("Couldn't reach the hub");
    state.down = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".posts-calm")).toContainText("No posts yet");
  });

  test("a slow read says it's reading", async ({ page }) => {
    await stubPosts(page, [madeUpPost("kettle")]);
    let letGo = () => {};
    const held = new Promise<void>((done) => (letGo = done));
    await page.route("**/api/posts", async (route) => {
      await held;
      await route.fallback();
    });
    await openPosts(page, hub);
    await expect(page.locator(".posts-calm")).toHaveText("Reading the posts…");
    letGo();
    await expect(page.locator(".posts-row")).toHaveCount(1);
  });
});

test.describe("one post", () => {
  test("opens from the list and goes back to it", async ({ page }) => {
    await stubPosts(page, [madeUpPost("kettle")]);
    await openPosts(page, hub);
    await page.locator(".posts-row").click();
    await expect(one(page).locator(".posts-title")).toHaveText("The kettle at night");
    await expect(one(page).getByAltText("The picture")).toBeVisible();
    await page.getByRole("button", { name: "Posts", exact: true }).click();
    await expect(one(page)).toHaveCount(0);
    await expect(page.locator(".posts-row")).toBeFocused();
  });

  test("going back lands where the list was scrolled to", async ({ page }) => {
    await stubPosts(page, Array.from({ length: 9 }, (_, day) => madeUpPost(`cup-${day}`, { title: `Cup ${day}`, state: "scheduled", goesOut: fromNow(24 * (day + 1)) })));
    await openPosts(page, hub, { still: false });
    await expect(page.locator(".posts-row")).toHaveCount(9);
    const list = page.locator('.tab-page[data-tab="Posts"]');
    await row(page, "Cup 6").evaluate((element) => element.scrollIntoView({ block: "center" }));
    // Playwright may scroll the list again before its click lands, so the place is read at the tap itself.
    const place = await row(page, "Cup 6").evaluate((element) => {
      const { scrollTop } = element.closest(".tab-page")!;
      (element as HTMLElement).click();
      return scrollTop;
    });
    expect(place).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Posts", exact: true }).click();
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(place);
  });

  test("closing the panel or switching tabs comes back to the list", async ({ page }) => {
    const post = madeUpPost("kettle");
    await stubPosts(page, [post]);
    await openPosts(page, hub, { ref: refOf(post) });
    await expect(one(page)).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.locator("#focus")).toBeHidden();
    await page.locator(".tag", { hasText: /^Mars$/ }).press("Enter");
    await page.getByRole("tab", { name: "Posts" }).click();
    await expect(page.locator(".posts-row")).toHaveCount(1);
    await expect(one(page)).toHaveCount(0);
  });

  test("a link to a post that's gone shows the list", async ({ page }) => {
    await stubPosts(page, [madeUpPost("kettle")]);
    await openPosts(page, hub, { ref: "boxcutter/long-gone" });
    await expect(page.locator(".posts-row")).toHaveCount(1);
  });

  test("words are shown as plain text, with addresses and hashtags marked", async ({ page }) => {
    const post = madeUpPost("kettle", { title: "<img src=x onerror=alert(1)>" });
    post.pages[0].words = "<b>Hot</b> kettle. See example.com/tools.\n#kettle";
    await stubPosts(page, [post]);
    await openPosts(page, hub, { ref: refOf(post) });
    await expect(one(page).locator(".posts-title")).toHaveText("<img src=x onerror=alert(1)>");
    await expect(one(page).locator(".posts-words")).toContainText("<b>Hot</b> kettle.");
    await expect(one(page).locator(".posts-words b")).toHaveText(["example.com/tools", "#kettle"]);
    await expect(one(page).locator(".posts-words a")).toHaveCount(0);
  });

  test("a tap or a sideways swipe turns to another page's words", async ({ page }) => {
    const post = madeUpPost("kettle");
    await stubPosts(page, [post]);
    await openPosts(page, hub, { ref: refOf(post) });
    const words = one(page).locator(".posts-words");
    await page.getByRole("button", { name: "Facebook" }).click();
    await expect(words).toHaveText("Somebody left the kettle on.");
    const swipe = (from: number, to: number) =>
      one(page).locator(".posts-text").evaluate((text, [start, end]) => {
        const touch = (clientX: number) => new Touch({ identifier: 1, target: text, clientX, clientY: 400 });
        text.dispatchEvent(new TouchEvent("touchstart", { touches: [touch(start)] }));
        text.dispatchEvent(new TouchEvent("touchend", { changedTouches: [touch(end)] }));
      }, [from, to]);
    await swipe(200, 170);
    await expect(words).toHaveText("Somebody left the kettle on.");
    await swipe(300, 200);
    await expect(words).toContainText("#kettle");
    await expect(page.getByRole("button", { name: "Instagram" })).toHaveAttribute("aria-pressed", "true");
    await swipe(300, 200);
    await expect(words).toContainText("#kettle");
  });

  test("one page only: no switch, just its name", async ({ page }) => {
    const post = madeUpPost("kettle");
    post.pages.splice(1);
    await stubPosts(page, [post]);
    await openPosts(page, hub, { ref: refOf(post) });
    await expect(one(page).locator(".posts-only")).toHaveText("On LinkedIn only");
    await expect(one(page).locator(".posts-page")).toHaveCount(0);
  });

  for (const [state, hours, says, isDark] of [
    ["waiting", 48, /^(?!Was|Went)/, false],
    ["waiting", -48, /^Was for /, false],
    ["changing", 48, /^(?!Was|Went)/, false],
    ["scheduled", 48, /^(?!Was|Went)/, false],
    ["pulled", 48, /^Was for /, true],
    ["failed", -48, /^Was for /, true],
  ] as const) {
    test(`${state}, ${hours} hours from now: its day line and its light`, async ({ page }) => {
      const post = madeUpPost("kettle", { state, goesOut: fromNow(hours) });
      await stubPosts(page, [post]);
      await openPosts(page, hub, { ref: refOf(post) });
      await expect(one(page).locator(".posts-when")).toHaveText(says);
      await expect(one(page)).toHaveClass(isDark ? /posts-off/ : /^posts-one$/);
      await expect(one(page).locator(".posts-went")).toHaveCount(0);
    });
  }

  test("once it's out: a safe link per page, and why a page turned it down", async ({ page }) => {
    const post = outPost("kettle");
    post.pages[1] = { ...post.pages[1], link: null, problem: "The clip was too long." };
    post.pages[2] = { ...post.pages[2], link: "javascript:alert(1)" };
    await stubPosts(page, [post]);
    await openPosts(page, hub, { ref: refOf(post) });
    await expect(one(page).locator(".posts-when")).toHaveText(/^Went out .+, not on Facebook$/);
    await expect(one(page).locator(".posts-went a")).toHaveCount(1);
    await expect(one(page).locator(".posts-went a")).toHaveAttribute("href", LINKEDIN);
    await expect(one(page).locator(".posts-went li").nth(1)).toContainText("The clip was too long.");
    await expect(one(page).locator(".posts-went li").nth(2)).toHaveText("InstagramWent out");
  });

  test("the frame takes the picture's real shape", async ({ page }) => {
    const post = madeUpPost("kettle");
    await stubPosts(page, [post]);
    await openPosts(page, hub, { ref: refOf(post) });
    const shape = () => one(page).locator(".posts-frame").evaluate((frame) => frame.getBoundingClientRect().width / frame.getBoundingClientRect().height);
    await expect.poll(shape).toBeCloseTo(1, 1);
  });
});

test.describe("the clip", () => {
  test("plays with sound from one tap, pauses, mutes, moves, and offers to play again", async ({ page }) => {
    const post = clipPost("kettle");
    await stubPosts(page, [post]);
    await sendClip(page);
    await openPosts(page, hub, { ref: refOf(post) });
    const video = one(page).locator("video");
    await expect(page.locator(".posts-listen")).toHaveText("Play with sound0:03");
    await expect(video).toHaveJSProperty("paused", true);
    await page.locator(".posts-listen").click();
    await page.getByRole("button", { name: "Pause" }).click();
    await expect(video).toHaveJSProperty("paused", true);
    await expect(video).toHaveJSProperty("muted", false);
    const sound = page.getByRole("button", { name: "Sound" });
    await sound.click();
    await expect(sound).toHaveAttribute("aria-pressed", "false");
    await expect(video).toHaveJSProperty("muted", true);
    await page.getByRole("slider").fill("2");
    await expect(page.locator(".posts-time")).toHaveText("0:02");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect(page.locator(".posts-listen")).toContainText("Play again");
  });

  test("no sound: says so, and has no sound button", async ({ page }) => {
    const post = clipPost("kettle", { media: { file: "clip.webm", kind: "video", cover: null, hasSound: false } });
    await stubPosts(page, [post]);
    await sendClip(page);
    await openPosts(page, hub, { ref: refOf(post) });
    await expect(page.locator(".posts-listen")).toHaveText("Playno sound on this one");
    await page.locator(".posts-listen").click();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sound" })).toHaveCount(0);
  });

  test("a clip that won't load says so and can be tried again", async ({ page }) => {
    const post = clipPost("kettle");
    await stubPosts(page, [post]);
    const sent = await sendClip(page, { status: 404 });
    await openPosts(page, hub, { ref: refOf(post) });
    await expect(page.locator(".posts-missing")).toContainText("The clip didn't load.");
    sent.status = 200;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".posts-listen")).toHaveText("Play with sound0:03");
  });

  for (const [how, leave] of [
    ["going back", (page: Page) => page.getByRole("button", { name: "Posts", exact: true }).click()],
    ["closing the panel", (page: Page) => page.getByRole("button", { name: "Close", exact: true }).click()],
    ["opening the note", (page: Page) => page.evaluate(() => (window as unknown as FootWindow).doors.noteOpened(true))],
    [
      "hiding the page",
      (page: Page) =>
        page.evaluate(() => {
          Object.defineProperty(document, "hidden", { configurable: true, value: true });
          document.dispatchEvent(new Event("visibilitychange"));
        }),
    ],
  ] as const) {
    test(`${how} stops the clip and lets go of it`, async ({ page }) => {
      const post = clipPost("kettle");
      await stubPosts(page, [post]);
      await stubFoot(page);
      await sendClip(page);
      await openPosts(page, hub, { ref: refOf(post) });
      await page.locator(".posts-listen").click();
      await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
      const video = await one(page).locator("video").elementHandle();
      await leave(page);
      expect(await video!.evaluate((clip: HTMLVideoElement) => [clip.paused, clip.hasAttribute("src")])).toEqual([true, false]);
    });
  }
});

test.describe("an open post while the posts are read again", () => {
  test("nothing new leaves it, its page and its playing clip alone", async ({ page }) => {
    const post = clipPost("kettle");
    const state = await stubPosts(page, [post]);
    await stubFoot(page);
    await sendClip(page);
    await openPosts(page, hub, { ref: refOf(post) });
    await page.getByRole("button", { name: "Facebook" }).click();
    await page.locator(".posts-listen").click();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    const before = await one(page).elementHandle();
    const reads = state.reads;
    await readAgain(page);
    expect(state.reads).toBeGreaterThan(reads);
    expect(await before!.evaluate((article) => article.isConnected && article.querySelector("video")!.hasAttribute("src"))).toBe(true);
    await expect(page.getByRole("button", { name: "Facebook" })).toHaveAttribute("aria-pressed", "true");
  });

  test("a new version redraws it on the same page, but never under a note being typed", async ({ page }) => {
    const post = madeUpPost("kettle");
    const state = await stubPosts(page, [post]);
    await stubFoot(page);
    await openPosts(page, hub, { ref: refOf(post) });
    await page.getByRole("button", { name: "Facebook" }).click();
    await page.evaluate(() => (window as unknown as FootWindow).doors.noteOpened(true));
    state.posts = [{ ...post, version: "v2", title: "The kettle at dawn" }];
    await readAgain(page);
    await expect(one(page).locator(".posts-title")).toHaveText("The kettle at night");
    await page.evaluate(() => (window as unknown as FootWindow).doors.noteOpened(false));
    await readAgain(page);
    await expect(one(page).locator(".posts-title")).toHaveText("The kettle at dawn");
    await expect(one(page).locator(".posts-foot")).toHaveText("Foot for waiting v2");
    await expect(one(page).getByAltText("The picture")).toHaveAttribute("src", /v=v2$/);
    await expect(page.getByRole("button", { name: "Facebook" })).toHaveAttribute("aria-pressed", "true");
  });

  test("an answer changes the parts above it, keeps the foot, and updates the list behind", async ({ page }) => {
    const post = madeUpPost("kettle", { state: "scheduled" });
    const state = await stubPosts(page, [post]);
    await stubFoot(page);
    await openPosts(page, hub, { ref: refOf(post) });
    const foot = await one(page).locator(".posts-foot").elementHandle();
    state.posts = [{ ...post, state: "pulled" }];
    await page.evaluate(() => {
      const { doors, footPost } = window as unknown as FootWindow;
      doors.changed({ ...(footPost as object), state: "pulled" });
    });
    await expect(one(page)).toHaveClass(/posts-off/);
    await expect(one(page).locator(".posts-when")).toHaveText(/^Was for /);
    await readAgain(page);
    expect(await foot!.evaluate((element) => element.isConnected)).toBe(true);
    await page.getByRole("button", { name: "Posts", exact: true }).click();
    await expect(page.locator(".posts-row")).toContainText("Pulled. It didn't go out.");
  });

  test("an answer that finds another version shows its words above the same foot", async ({ page }) => {
    const post = madeUpPost("kettle");
    const state = await stubPosts(page, [post]);
    await stubFoot(page);
    await openPosts(page, hub, { ref: refOf(post) });
    const foot = await one(page).locator(".posts-foot").elementHandle();
    const next = { ...post, version: "v2", title: "The kettle at dawn", pages: [{ ...post.pages[0], words: "New words." }] };
    state.posts = [next];
    await page.evaluate((now) => (window as unknown as FootWindow).doors.changed(now), next);
    await expect(one(page).locator(".posts-title")).toHaveText("The kettle at dawn");
    await expect(one(page).locator(".posts-words")).toHaveText("New words.");
    expect(await foot!.evaluate((element) => element.isConnected)).toBe(true);
  });

  test("a post that comes in later shows up by itself", async ({ page }) => {
    await page.clock.install();
    const state = await stubPosts(page, [madeUpPost("kettle")]);
    await openPosts(page, hub);
    await expect(page.locator(".posts-row")).toHaveCount(1);
    state.posts = [madeUpPost("kettle"), madeUpPost("teapot")];
    await page.clock.fastForward(61_000);
    await expect(page.locator(".posts-row")).toHaveCount(2);
  });

  test("it went out meanwhile: the links show and the foot goes", async ({ page }) => {
    const post = madeUpPost("kettle", { state: "scheduled" });
    const state = await stubPosts(page, [post]);
    await stubFoot(page);
    await openPosts(page, hub, { ref: refOf(post) });
    await expect(one(page).locator(".posts-foot")).toHaveCount(1);
    state.posts = [outPost("kettle", { goesOut: post.goesOut })];
    await readAgain(page);
    await expect(one(page).locator(".posts-went a")).toHaveCount(3);
    await expect(one(page).locator(".posts-foot")).toHaveCount(0);
  });

  test("the note closing puts the scroll back", async ({ page }) => {
    const post = madeUpPost("kettle");
    post.pages[0].words = Array.from({ length: 60 }, (_, line) => `Line ${line}`).join("\n");
    await stubPosts(page, [post]);
    await stubFoot(page);
    await openPosts(page, hub, { ref: refOf(post) });
    const read = one(page).locator(".posts-read");
    await read.evaluate((element) => (element.scrollTop = 300));
    await page.evaluate(() => (window as unknown as FootWindow).doors.noteOpened(true));
    await read.evaluate((element) => (element.scrollTop = 0));
    await page.evaluate(() => (window as unknown as FootWindow).doors.noteOpened(false));
    await expect(read).toHaveJSProperty("scrollTop", 300);
  });
});

for (const [name, viewport] of [
  ["small phone", { width: 375, height: 667 }],
  ["sideways", { width: 844, height: 390 }],
] as const) {
  test(`${name}: the page switch and the clip's button are on screen, nothing runs off the side`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const post = clipPost("kettle");
    await stubPosts(page, [post]);
    await sendClip(page);
    await openPosts(page, hub, { ref: refOf(post) });
    await expect(page.locator(".posts-listen")).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".posts-pages")).toBeInViewport({ ratio: 1 });
    // The scrolling part runs to the panel's edges on purpose, so look at what's in it.
    const offSide = await one(page).locator(".posts-top, .posts-frame, .posts-play, .posts-pages, .posts-words").evaluateAll((parts) =>
      parts.filter((part) => part.getBoundingClientRect().left < 0 || part.getBoundingClientRect().right > innerWidth).map((part) => part.className),
    );
    expect(offSide).toEqual([]);
  });
}

test("with motion on, a page turn slides in from its side", async ({ page }) => {
  const post = madeUpPost("kettle");
  await stubPosts(page, [post]);
  await openPosts(page, hub, { ref: refOf(post), still: false });
  await page.getByRole("button", { name: "Instagram" }).click();
  await expect(one(page).locator(".posts-words")).toHaveClass(/posts-from-right/);
  await page.getByRole("button", { name: "LinkedIn" }).click();
  await expect(one(page).locator(".posts-words")).toHaveClass(/posts-from-left/);
});
