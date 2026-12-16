import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, iPhone15Landscape, iPhoneSE, type BootedHub } from "./boot";
import { expectNoSidewaysOverflow, house, mockHub } from "./mocked";

// Step 77b: the community hall on the phone. The hall's routes are mocked
// here (77a builds the real ones); the page's own files come from the real server.
test.use(iPhone15);

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub();
});
test.afterAll(async () => hub?.close());

const ROSTER = [
  { agent: "maya", name: "Maya", role: "Planner" },
  { agent: "hexx", name: "Hexx", role: "Builder" },
  { agent: "c", name: "C", role: "Tester" },
  { agent: "mello", name: "Mello", role: "Reviewer" },
  { agent: "jig", name: "Jig", role: "Fixer" },
  { agent: "mars", name: "Mars", role: "Researcher" },
  { agent: "sora", name: "Sora", role: "Designer" },
  { agent: "neo", name: "Neo", role: "Ops" },
  { agent: "big-bro", name: "Big Bro", role: "Big picture" },
  { agent: "benjamin", name: "Benjamin", role: "Money" },
];

const TOPIC = { id: "t2", title: "Study night: closures", startedAt: "2026-12-13T09:00:00Z" };
const TURNS = [
  { who: "you", text: "@Hexx what's a closure, short?", at: "" },
  { who: "agent", agent: "hexx", name: "Hexx", text: "A function that **remembers** the variables around it.", at: "" },
  { who: "agent", agent: "c", name: "C", text: "Test it: make a counter.", at: "" },
  { who: "landed", text: "build a tiny counter to see it", at: "" },
];

type Hall = { topic: typeof TOPIC; turns: unknown[]; answering: boolean; roster: typeof ROSTER; topics: unknown[] };
const hallOf = (more: Partial<Hall> = {}): Hall => ({
  topic: TOPIC,
  turns: TURNS,
  answering: false,
  roster: ROSTER,
  topics: [
    { id: "t1", title: "Side project ideas", startedAt: "2026-12-12T09:00:00Z", kept: true },
    { ...TOPIC, kept: false },
  ],
  ...more,
});

const STREET = [house("bakery", "working"), house("rocket", "needs-you"), house("kite-shop"), house("garden", "dark")];

/** Mocks the street and the hall; returns every POST the hall got, in order. */
async function mockHall(page: Page, { houses = STREET, hall = hallOf(), fullView = true } = {}) {
  const posts: { path: string; body: unknown }[] = [];
  let current = hall;
  await mockHub(page, houses, {}, (path, body) => {
    posts.push({ path, body });
    if (path === "/api/hall/send") return { sent: true };
    if (path === "/api/hall/keep") return { kept: true, file: "hall-notes/closures.md" };
    if (path === "/api/hall/idea") return { added: true };
    if (path === "/api/hall/new") {
      current = hallOf({ topic: { id: "t3", title: "New topic", startedAt: "2026-12-13T10:00:00Z" }, turns: [] });
      return current;
    }
    if (path === "/api/hall/open") return hallOf({ topic: { id: "t1", title: "Side project ideas", startedAt: "" }, turns: [] });
    return { ok: true };
  });
  await page.route("**/api/hall", (route) => route.fulfill({ json: current }));
  if (!fullView) await page.route("**/api/hall/full-view", (route) => route.fulfill({ status: 404, body: "Not found" }));
  return posts;
}

const hallHouse = (page: Page) => page.getByRole("button", { name: "Community hall" });

test("the hall stands on an empty street and on a full one", async ({ page }) => {
  await mockHall(page, { houses: [] });
  await page.goto(hub.origin);
  await expect(hallHouse(page)).toBeVisible();
  const box = await hallHouse(page).boundingBox();
  expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await mockHall(page, { houses: Array.from({ length: 6 }, (_, at) => house(`house-${at}`, at === 0 ? "needs-you" : "working")) });
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(6);
  await expect(hallHouse(page)).toBeVisible();
  // The hall has its own lot: no house button sits on top of it.
  const hall = await hallHouse(page).boundingBox();
  for (const button of await page.locator(".house").all()) {
    const other = await button.boundingBox();
    if (hall === null || other === null) continue;
    const across = Math.min(hall.x + hall.width, other.x + other.width) - Math.max(hall.x, other.x);
    const down = Math.min(hall.y + hall.height, other.y + other.height) - Math.max(hall.y, other.y);
    expect(across > 4 && down > 4).toBe(false);
  }
});

test("tapping the hall walks the crew in, then opens the hall with everyone in the strip", async ({ page }) => {
  await mockHall(page);
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(4);
  await hallHouse(page).tap();
  await expect(page.locator("#hall")).toBeVisible({ timeout: 4000 });
  expect(page.url()).toMatch(/#hall$/);
  await expect(page.locator("#hall-topic")).toHaveText(TOPIC.title);
  const strip = page.locator("#hall-crew");
  await expect(strip.getByRole("button")).toHaveCount(ROSTER.length);
  for (const member of ROSTER) await expect(strip.getByRole("button", { name: member.name, exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Back to the street" }).tap();
  await expect(page.locator("#home")).toBeVisible();
  await expect(hallHouse(page)).toBeVisible();
});

test("under reduced motion the hall opens straight away, and Enter opens it from the keyboard", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockHall(page);
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(4);
  await hallHouse(page).tap();
  await expect(page.locator("#hall")).toBeVisible({ timeout: 500 });
  await page.goBack();
  await expect(page.locator("#home")).toBeVisible();
  await hallHouse(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#hall")).toBeVisible({ timeout: 500 });
});

test("#hall opens the hall directly; bubbles show face, name and role; the landed card stands apart", async ({ page }) => {
  await mockHall(page);
  await page.goto(`${hub.origin}/#hall`);
  await expect(page.locator("#hall")).toBeVisible();
  const hexx = page.locator(".hall-turn", { hasText: "remembers" });
  await expect(hexx.locator(".hall-name")).toHaveText("Hexx");
  await expect(hexx.locator(".hall-role")).toHaveText("Builder");
  await expect(hexx.locator("img.hall-face")).toHaveCount(1);
  await expect(hexx.locator("strong", { hasText: "remembers" })).toHaveCount(1);
  await expect(page.locator(".hall-turn", { hasText: "counter." }).locator(".hall-role")).toHaveText("Tester");
  const reaction = page.locator(".hall-turn", { hasText: "counter." });
  const fold = page.locator(".hall-fold button");
  await expect(reaction).toBeHidden();
  await expect(fold).toHaveText("+1 · C");
  await fold.click();
  await expect(reaction).toBeVisible();
  await fold.click();
  await expect(reaction).toBeHidden();
  await expect(page.locator(".hall-landed")).toHaveText("Landed on: build a tiny counter to see it");
  const mine = page.locator("#hall-log .turn.you");
  await expect(mine.locator(".mention")).toHaveText("@Hexx");
  const [log, bubble] = await Promise.all([page.locator("#hall-log").boundingBox(), mine.boundingBox()]);
  expect((bubble?.x ?? 0) + (bubble?.width ?? 0)).toBeGreaterThan((log?.x ?? 0) + (log?.width ?? 0) - 4);
  await page.getByRole("button", { name: "Back to the street" }).tap();
  await expect(page.locator("#home")).toBeVisible();
});

test("while the crew talks: a pulse and Stop, and the hall reads again about once a second", async ({ page }) => {
  const posts = await mockHall(page, { hall: hallOf({ answering: true }) });
  let reads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/hall" && request.method() === "GET") reads += 1;
  });
  await page.goto(`${hub.origin}/#hall`);
  await expect(page.locator("#hall-talking")).toHaveText(/the crew is talking/);
  await expect.poll(() => reads, { timeout: 4000 }).toBeGreaterThanOrEqual(3);
  await page.getByRole("button", { name: "Stop the crew" }).tap();
  await expect.poll(() => posts.map((post) => post.path)).toContain("/api/hall/stop");
});

test("whoever you @named types in their colour, and their reply springs in", async ({ page }) => {
  const asked = [...TURNS, { who: "you", text: "@Maya can you dig into that?", at: "" }];
  await mockHall(page);
  const hall = { now: hallOf({ turns: asked, answering: true }) };
  await page.route("**/api/hall", (route) => route.fulfill({ json: hall.now }));
  await page.goto(`${hub.origin}/#hall`);
  const typing = page.locator("#hall-log .typing");
  await expect(typing).toContainText("Maya");
  await expect(typing.locator(".typing-dots i")).toHaveCount(3);
  await expect(page.locator("#hall-talking")).toHaveText(/Maya is talking/);
  await expect(page.locator("#hall-log [data-fresh]")).toHaveCount(0);

  hall.now = hallOf({ turns: [...asked, { who: "agent", agent: "maya", name: "Maya", text: "On it.", at: "" }], answering: false });
  const reply = page.locator("#hall-log .hall-turn").last();
  await expect(reply).toContainText("On it.");
  await expect(reply).toHaveAttribute("data-fresh", "yes");
  await expect(typing).toHaveCount(0);
  await expect(page.locator("#hall-log [data-fresh]")).toHaveCount(1);
});

test("send posts the text; Enter sends, Shift+Enter makes a new line; a crew tap and the @ list add a mention", async ({ page }) => {
  const posts = await mockHall(page);
  await page.goto(`${hub.origin}/#hall`);
  await expect(page.locator(".hall-landed")).toBeVisible();
  const field = page.locator("#hall-field");
  await page.locator("#hall-crew").getByRole("button", { name: "Mello", exact: true }).tap();
  await expect(field).toHaveValue("@Mello ");
  await page.getByRole("button", { name: "Mention someone" }).tap();
  await page.locator("#hall-mentions").getByRole("button", { name: /^Big Bro/ }).tap();
  await expect(field).toHaveValue("@Mello @Big Bro ");
  await field.pressSequentially("hi");
  await field.press("Shift+Enter");
  await field.pressSequentially("there");
  await field.press("Enter");
  await expect.poll(() => posts.find((post) => post.path === "/api/hall/send")?.body).toEqual({ text: "@Mello @Big Bro hi\nthere" });
  await expect(field).toHaveValue("");
});

test("a long press on a crew face shows their role", async ({ page }) => {
  await mockHall(page);
  await page.goto(`${hub.origin}/#hall`);
  const sora = page.locator("#hall-crew").getByRole("button", { name: "Sora", exact: true });
  await sora.dispatchEvent("pointerdown", { clientX: 1, clientY: 1 });
  await expect(page.locator("#hall-said")).toHaveText("Sora: Designer", { timeout: 2000 });
  await sora.dispatchEvent("pointerup");
});

test("Keep this and That's a project post, with toasts", async ({ page }) => {
  const posts = await mockHall(page);
  await page.goto(`${hub.origin}/#hall`);
  await expect(page.locator(".hall-landed")).toBeVisible();
  await page.getByRole("button", { name: "Hall actions" }).tap();
  await page.getByRole("button", { name: "Keep this" }).tap();
  await expect(page.locator(".game-pop", { hasText: "KEPT" })).toBeVisible();
  await expect(page.locator("#hall-said")).toHaveText("Kept. It stays in Past topics.");
  expect(posts.map((post) => post.path)).toContain("/api/hall/keep");

  await page.getByRole("button", { name: "Hall actions" }).tap();
  await page.getByRole("button", { name: "That's a project" }).tap();
  const idea = page.getByRole("textbox", { name: "The idea" });
  await expect(idea).toHaveValue("build a tiny counter to see it");
  await idea.fill("a tiny counter app");
  await page.getByRole("button", { name: "Add idea" }).tap();
  await expect(page.locator(".game-pop", { hasText: "IDEA ADDED" })).toBeVisible();
  expect(posts.find((post) => post.path === "/api/hall/idea")?.body).toEqual({ text: "a tiny counter app" });
  await expect(page.locator("#hall-panel")).toBeHidden();
});

test("New topic starts fresh, Past topics reopens one, and Open in Terminal hides when the hub lacks it", async ({ page }) => {
  const posts = await mockHall(page, { fullView: false });
  await page.goto(`${hub.origin}/#hall`);
  await expect(page.locator(".hall-landed")).toBeVisible();
  await page.getByRole("button", { name: "Hall actions" }).tap();
  await page.getByRole("button", { name: "New topic" }).tap();
  await expect(page.locator("#hall-topic")).toHaveText("New topic");
  await expect(page.locator(".hall-landed")).toHaveCount(0);
  await expect(page.locator(".game-pop", { hasText: "NEW TOPIC" })).toBeVisible();
  expect(posts.map((post) => post.path)).toContain("/api/hall/new");

  await page.getByRole("button", { name: "Hall actions" }).tap();
  await page.getByRole("button", { name: "Past topics" }).tap();
  await page.locator("#hall-panel").getByRole("button", { name: /Side project ideas/ }).tap();
  await expect.poll(() => posts.find((post) => post.path === "/api/hall/open")?.body).toEqual({ id: "t1" });
  await expect(page.locator("#hall-panel")).toBeHidden();

  await page.getByRole("button", { name: "Hall actions" }).tap();
  await page.getByRole("button", { name: "Open in Terminal" }).tap();
  await expect(page.locator("#hall-said")).toHaveText(/can't open the hall in Terminal/);
  await page.getByRole("button", { name: "Hall actions" }).tap();
  await expect(page.getByRole("button", { name: "Open in Terminal" })).toHaveCount(0);
});

// Step 78: voice. Without a voice API the hub 404s; with one, the phone has no mic here, so a call shows why.
const VOICE_READY = {
  ready: true,
  missing: null,
  voices: { hexx: "am_adam" },
  choices: [
    { id: "am_adam", label: "Adam" },
    { id: "af_bella", label: "Bella" },
  ],
  enrolled: 1,
  needed: 3,
  phrases: ["first one", "the quick brown fox", "third one"],
};

async function mockVoice(page: Page, answer: unknown) {
  await page.route("**/api/hall/voice", (route) => (answer === null ? route.fulfill({ status: 404, body: "Not found" }) : route.fulfill({ json: answer })));
}

test("without voice on the Mac: the call button says so, and Voices shows the same words", async ({ page }) => {
  await mockHall(page);
  await mockVoice(page, null);
  await page.goto(`${hub.origin}/#hall`);
  const callButton = page.getByRole("button", { name: "Call the crew" });
  await expect(callButton).toBeVisible();
  await callButton.tap();
  await expect(page.locator("#hall-said")).toHaveText("Voice isn't set up on the Mac yet.");
  await expect(page.locator("#hall-call")).toBeHidden();
  await page.getByRole("button", { name: "Hall actions" }).tap();
  await page.getByRole("button", { name: "Voices" }).tap();
  await expect(page.locator("#hall-voices")).toHaveText("Voice isn't set up on the Mac yet.");
});

test("Crew talks out loud stays on across a reload", async ({ page }) => {
  await mockHall(page);
  await mockVoice(page, null);
  await page.goto(`${hub.origin}/#hall`);
  const outLoud = page.locator("#hall-out-loud");
  await expect(outLoud).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Hall actions" }).tap();
  await outLoud.tap();
  await expect(outLoud).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.locator(".hall-landed")).toBeVisible();
  await expect(outLoud).toHaveAttribute("aria-pressed", "true");
});

test("Voices lists the crew with their voice, and the phrase to teach it", async ({ page }) => {
  await mockHall(page);
  await mockVoice(page, VOICE_READY);
  await page.goto(`${hub.origin}/#hall`);
  await expect(page.locator(".hall-landed")).toBeVisible();
  await page.getByRole("button", { name: "Hall actions" }).tap();
  await page.getByRole("button", { name: "Voices" }).tap();
  await expect(page.locator(".hall-voice")).toHaveCount(ROSTER.length);
  await expect(page.getByRole("combobox", { name: "Hexx's voice" })).toHaveValue("am_adam");
  await expect(page.getByRole("button", { name: "Hear Hexx" })).toBeVisible();
  await expect(page.locator(".hall-phrase")).toHaveText("“the quick brown fox”");
  await expect(page.locator(".hall-teach-count")).toHaveText("1 of 3");
  await expectNoSidewaysOverflow(page);
});

test("a call opens over the hall with the crew on it; with no mic it says why; hang up closes it", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  await mockHall(page);
  await mockVoice(page, VOICE_READY);
  await page.goto(`${hub.origin}/#hall`);
  await expect(page.locator(".hall-landed")).toBeVisible();
  await page.getByRole("button", { name: "Call the crew" }).tap();
  const call = page.locator("#hall-call");
  await expect(call).toBeVisible();
  await expect(call.locator(".hall-call-tile")).toHaveCount(ROSTER.length + 1);
  await expect(page.locator("#hall-call-time")).toHaveText(/^0:0\d$/);
  await expect(page.locator("#hall-call-said")).toHaveText(/mic is off/);
  await expect(page.locator("#hall-composer")).toBeHidden();
  await expect(page.locator("#hall-log")).toBeVisible();
  await page.getByRole("button", { name: "Hang up" }).tap();
  await expect(call).toBeHidden();
  await expect(page.locator("#hall-composer")).toBeVisible();
});

test("after a call the hall stays open on the talk: replies unfolded, newest in view, composer ready", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  const many = Array.from({ length: 12 }, (_, at) => ({ who: "you", text: `line ${at}`, at: "" }));
  await mockHall(page, { hall: hallOf({ turns: [...many, ...TURNS] }) });
  await mockVoice(page, VOICE_READY);
  await page.goto(`${hub.origin}/#hall`);
  const reaction = page.locator(".hall-turn", { hasText: "counter." });
  await expect(reaction).toBeHidden();
  await page.getByRole("button", { name: "Call the crew" }).tap();
  await expect(reaction).toBeVisible();
  await page.getByRole("button", { name: "Hang up" }).tap();
  await expect(page.locator("#hall-call")).toBeHidden();
  await expect(page.locator("#hall")).toBeVisible();
  // A phone keeps the keyboard down after a call; the box stays ready to tap.
  await expect(page.locator("#hall-field")).toBeVisible();
  await expect(page.locator("#hall-field")).not.toBeFocused();
  // Through the next read of the hall too, not just the redraw at hang-up.
  await page.waitForRequest((request) => new URL(request.url()).pathname === "/api/hall", { timeout: 8000 });
  await expect(reaction).toBeVisible();
  await expect(page.locator(".hall-landed")).toBeInViewport();
});

for (const [name, device] of [
  ["320px", iPhoneSE],
  ["landscape", iPhone15Landscape],
] as const) {
  test.describe(name, () => {
    test.use(device);

    test("nothing sticks out sideways on the street or in the hall, and the hall's buttons are 44px", async ({ page }) => {
      await mockHall(page);
      await page.goto(hub.origin);
      await expect(page.locator(".house")).toHaveCount(4);
      await expect(hallHouse(page)).toBeVisible();
      await expectNoSidewaysOverflow(page);
      await hallHouse(page).tap();
      await expect(page.locator(".hall-landed")).toBeVisible({ timeout: 4000 });
      await expectNoSidewaysOverflow(page);
      if (name === "landscape") await expect(page.locator("#hall-crew"), "on its side the talk gets the room; @ still lists the crew").toBeHidden();
      await page.getByRole("button", { name: "Hall actions" }).tap();
      await expectNoSidewaysOverflow(page);
      await page.getByRole("button", { name: "Hall actions" }).tap();
      await page.getByRole("button", { name: "Mention someone" }).tap();
      await expectNoSidewaysOverflow(page);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLButtonElement>("#hall button")]
          .filter((button) => button.offsetParent !== null)
          .map((button) => ({ name: button.getAttribute("aria-label") ?? button.textContent ?? "", box: { width: button.offsetWidth, height: button.offsetHeight } }))
          .filter(({ box }) => box.width < 44 || box.height < 44)
          .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`),
      );
      expect(small).toEqual([]);
    });

    test("a call and the Voices panel fit, with 44px buttons", async ({ page }) => {
      await page.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", "NotAllowedError"));
      });
      await mockHall(page);
      await mockVoice(page, VOICE_READY);
      await page.goto(`${hub.origin}/#hall`);
      await expect(page.locator(".hall-landed")).toBeVisible();
      await page.getByRole("button", { name: "Hall actions" }).tap();
      await page.getByRole("button", { name: "Voices" }).tap();
      await expect(page.locator(".hall-voice").first()).toBeVisible();
      await expectNoSidewaysOverflow(page);
      await page.getByRole("button", { name: "Not now" }).tap();
      await page.getByRole("button", { name: "Call the crew" }).tap();
      await expect(page.locator("#hall-call-said")).toHaveText(/mic is off/);
      await expectNoSidewaysOverflow(page);
      for (const name of ["Mute", "Hang up"]) {
        const box = await page.getByRole("button", { name }).boundingBox();
        expect(Math.min(box?.width ?? 0, box?.height ?? 0), name).toBeGreaterThanOrEqual(44);
      }
    });
  });
}

test("four pictures stack beside their words instead of covering them", async ({ page }) => {
  await mockHall(page);
  await page.goto(`${hub.origin}/#hall`);
  await expect(page.locator("#hall")).toBeVisible();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  await page.locator("#hall-picture-field").setInputFiles([1, 2, 3, 4].map((n) => ({ name: `shot-${n}.png`, mimeType: "image/png", buffer: png })));
  const words = page.locator("#hall-attached-words");
  await expect(words).toHaveText("4 pictures attached");
  await expect(page.locator("#hall-attached-thumbs img")).toHaveCount(4);
  const lastThumb = await page.locator("#hall-attached-thumbs img").last().boundingBox();
  const wordsBox = await words.boundingBox();
  expect(wordsBox!.x).toBeGreaterThanOrEqual(lastThumb!.x + lastThumb!.width);
  if (process.env.SHOT) await page.locator("#hall-attached").screenshot({ path: process.env.SHOT });
});
