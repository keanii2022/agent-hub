import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "./boot";
import { agentSaid, expectNoSidewaysOverflow, house, mockHub, readOf } from "./mocked";

// Step 61b: weird content on the phone page. House names with HTML go through
// the real server; replies the fake claude can't say come from canned /api answers.
test.use(iPhone15);

const XSS_HOUSE = "<img src=x onerror=window.__xss=1>";
const LONG_NAME = "a-house-name-that-is-exactly-sixty-characters-long-0123456789".slice(0, 60);
const EMOJI_HOUSE = "🏠 casa ñ 家";
const BIDI_HOUSE = "‮esuoh-idib";
let hub: BootedHub;
let errors: string[] = [];

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub([XSS_HOUSE, LONG_NAME, EMOJI_HOUSE, BIDI_HOUSE]);
});
test.afterAll(async () => hub?.close());
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (problem) => errors.push(problem.message));
  await page.addInitScript(() => {
    (window as unknown as { __xss?: number }).__xss = 0;
  });
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

const xssRan = (page: Page) => page.evaluate(() => (window as unknown as { __xss?: number }).__xss);

test("a seventh house on the street isn't shown: the street holds six", async ({ page }) => {
  test.setTimeout(90_000);
  const seven = await bootHub(["two", "three", "four", "five", "six", "seven"]);
  try {
    await page.goto(seven.pairLink);
    await expect(page.locator(".house")).toHaveCount(6);
    await expect(page.locator(".house .name", { hasText: "seven" })).toHaveCount(0);
  } finally {
    await seven.close();
  }
});

test("HTML, emoji and bidi house names show as plain text on the cards and in the chat", async ({ page }) => {
  await page.goto(hub.pairLink);
  await expect(page.locator(".house")).toHaveCount(5);
  await expect(page.locator(".house .name", { hasText: XSS_HOUSE })).toHaveCount(1);
  await expect(page.locator("#houses img")).toHaveCount(0);
  await expect(page.locator(".house .name", { hasText: EMOJI_HOUSE })).toHaveCount(1);
  await page.locator(".house", { hasText: XSS_HOUSE }).tap();
  await expect(page.locator("#house-name")).toHaveText(XSS_HOUSE);
  await page.waitForTimeout(500);
  expect(await xssRan(page)).toBe(0);
  await page.getByRole("button", { name: "Back to the houses" }).tap();
  await page.locator(".house", { hasText: BIDI_HOUSE }).tap();
  await expect(page.locator("#house-name")).toHaveText(BIDI_HOUSE);
  await expectNoSidewaysOverflow(page);
});

// Step 125c: the bubble shows the reply's `short`; the whole reply opens in the "Full answer" sheet.
test("HTML and script in a reply are shown as text, never run, in the bubble and the full-answer sheet", async ({ page }) => {
  const nasty = `<img src=x onerror=window.__xss=1><script>window.__xss=2</script> **<b>bold</b>** \`<i>code</i>\``;
  const short = `short <img src=x onerror=window.__xss=3> version`;
  const full = `${nasty}\n\nThe rest of the long answer lives only in the sheet.`;
  await mockHub(page, [house("nasty")], { nasty: readOf("nasty", { turns: [{ who: "you", text: "hi" }, { ...agentSaid(full), short, full }] }) });
  await page.goto(`${hub.origin}/#nasty`);
  const reply = page.locator(".turn.agent").last();
  await expect(reply.locator(".reply.tldr")).toHaveText(short);
  await expect(reply).not.toContainText("The rest of the long answer");
  await reply.getByRole("button", { name: "Hexx's full answer" }).tap();
  const sheet = page.locator("#full-answer");
  await expect(sheet).toBeVisible();
  const body = sheet.locator(".sheet-body");
  await expect(body).toContainText("<img src=x onerror=window.__xss=1>");
  await expect(body).toContainText("<script>window.__xss=2</script>");
  await expect(body).toContainText("The rest of the long answer lives only in the sheet.");
  await expect(page.locator("#log img, #log script, #log b, #log i, #full-answer img, #full-answer script, #full-answer b, #full-answer i")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await xssRan(page)).toBe(0);
});

test("a 60-letter house name fits its house sign and the chat header", async ({ page }) => {
  await page.goto(hub.pairLink);
  const card = page.locator(".house", { hasText: LONG_NAME.slice(0, 20) });
  await expect(card).toBeVisible();
  const fits = await card.evaluate((element) => {
    const name = element.querySelector(".name") as HTMLElement;
    return name.getBoundingClientRect().right <= element.getBoundingClientRect().right;
  });
  expect(fits).toBe(true);
  await expectNoSidewaysOverflow(page);
  await card.tap();
  await expect(page.locator("#house-name")).toHaveText(LONG_NAME);
  await expectNoSidewaysOverflow(page);
});

test("zero houses says the street is empty", async ({ page }) => {
  await mockHub(page, []);
  await page.goto(hub.origin);
  await expect(page.locator("#home-said")).toHaveText("No houses on the street yet.");
  await expect(page.locator(".house")).toHaveCount(0);
});

// The real street holds six houses (STREET_HOLDS); this is the page's side if the API ever sends more.
test("60 houses all draw, scroll, and nothing sticks out sideways", async ({ page }) => {
  const street = Array.from({ length: 60 }, (_, at) => house(`house-${String(at).padStart(2, "0")}`, ["idle", "working", "needs-you", "dark"][at % 4]));
  await mockHub(page, street);
  await page.goto(hub.origin);
  await expect(page.locator(".house")).toHaveCount(60);
  await expectNoSidewaysOverflow(page);
  const last = page.locator(".house").last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(page.locator("#more")).toBeInViewport();
  await last.tap();
  await expect(page.locator("#house-name")).toHaveText("house-59");
});

test("long unbroken words and URLs wrap instead of pushing the page sideways", async ({ page }) => {
  const word = "x".repeat(400);
  const url = `https://example.invalid/${"very-long-path-segment-".repeat(30)}?q=${"z".repeat(200)}`;
  await mockHub(page, [house("words")], {
    words: readOf("words", {
      turns: [{ who: "you", text: word }, agentSaid(`${word}\n${url}\n\`${word}\``), { who: "you", text: url }, agentSaid(`- ${url}\n**${word}**`)],
      approvals: [{ id: "r1", words: `Hexx wants to run ${word}` }],
    }),
  });
  await page.goto(`${hub.origin}/#words`);
  await expect(page.locator(".turn")).toHaveCount(4);
  await expectNoSidewaysOverflow(page);
});

test("markdown edge cases render without breaking or injecting", async ({ page }) => {
  const text = ["**bold** and `code`", "- a bullet", "-not a bullet", "**unclosed bold", "`unclosed code", "``", "****", "* star bullet", "", "   ", "<!-- comment -->", "# heading?", "```\nfenced\n```"].join("\n");
  await mockHub(page, [house("md")], { md: readOf("md", { turns: [{ ...agentSaid(text), short: "**bold** and more" }] }) });
  await page.goto(`${hub.origin}/#md`);
  // Step 125b: the bubble is the plain short version; the markdown renders in the full-answer sheet.
  const reply = page.locator(".turn.agent");
  // The short version stays plain text, markdown and all.
  await expect(reply.locator(".reply.tldr")).toHaveText("**bold** and more");
  await expect(reply.locator(".reply.tldr strong")).toHaveCount(0);
  await reply.getByRole("button", { name: "Hexx's full answer" }).tap();
  const body = page.locator("#full-answer .sheet-body");
  await expect(body.locator("strong").first()).toHaveText("bold");
  await expect(body).toContainText("<!-- comment -->");
  await expect(page.locator("#full-answer script, #full-answer img")).toHaveCount(0);
  await expectNoSidewaysOverflow(page);
});

test("an empty reply and an emoji-only reply still draw a signed turn", async ({ page }) => {
  await mockHub(page, [house("empty")], { empty: readOf("empty", { turns: [{ who: "you", text: "" }, agentSaid(""), agentSaid("🎉👩‍👩‍👧‍👦🏳️‍🌈")] }) });
  await page.goto(`${hub.origin}/#empty`);
  await expect(page.locator(".turn")).toHaveCount(3);
  await expect(page.locator(".turn.agent .signed").first()).toHaveText("Hexx");
  await expect(page.locator(".turn.agent").last()).toContainText("🎉");
});

test("a very long reply scrolls inside the log and keeps the composer on screen", async ({ page }) => {
  const long = Array.from({ length: 2000 }, (_, at) => `line ${at} ${"words ".repeat(8)}`).join("\n");
  await mockHub(page, [house("long")], { long: readOf("long", { turns: [{ who: "you", text: "go" }, agentSaid(long)] }) });
  await page.goto(`${hub.origin}/#long`);
  // Step 125b: the bubble holds the short cut; all 2000 lines live in the full-answer sheet.
  const reply = page.locator(".turn.agent");
  await expect(reply.locator(".reply.tldr")).toContainText("line 0");
  await expect(reply).not.toContainText("line 1999");
  await expect(page.locator("#composer")).toBeInViewport();
  const scrolled = await page.locator("#log").evaluate((log) => log.scrollTop + log.clientHeight >= log.scrollHeight - 2);
  expect(scrolled).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
  await reply.getByRole("button", { name: "Hexx's full answer" }).tap();
  const body = page.locator("#full-answer .sheet-body");
  await expect(body).toContainText("line 1999");
  await body.getByText("line 1999", { exact: false }).last().scrollIntoViewIfNeeded();
  await expect(body.getByText("line 1999", { exact: false }).last()).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
});
