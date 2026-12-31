import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";

// The crew on the 3D home (phone/versions/stage/), step 167: ten standees gathered round the Hall
// building above the projects, tap one for Talk / School / Jobs, tap the Hall for the group chat.
// Sends are answered here, so no real crew run ever starts. STAGE_SHOTS=<folder> saves screenshots.

const PAGE = "/phone/versions/stage/index.html";
const CREW = ["Benjamin", "Big Bro", "C", "Hexx", "Jig", "Mars", "Maya", "Mello", "Neo", "Sora"];
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

const CLASSROOM = {
  crew: [
    {
      name: "sora",
      level: 2,
      provenUses: 3,
      goals: [{ id: "g1", goal: "Design screens people get at a glance", steps: 4, done: 2 }],
      exams: { verdict: "better", series: [{ checks: "role", model: "m", runs: [], verdict: "better" }] },
      thenVsNow: [{ at: "2026-12-15T10:00:00Z", older: "creations/first-poster.svg", newer: "creations/glass-poster.svg", winner: "newer", why: "Cleaner hierarchy and calmer type.", model: "m", judge: "j", tooSoon: false }],
      judgeTrusted: true,
      checkpoint: { start: "2026-12-20", end: "2026-12-22", open: false },
    },
  ],
};

const WHITEBOARD = {
  crew: [{ agent: "sora", payoffs: [{ lesson: "five-second-test", title: "Five second test", project: "boxcutter", result: "ok", at: "2026-12-17T10:00:00Z", newSinceSeen: false }, { lesson: "story-titles", title: "Name the real thing", project: "boxcutter", result: "ok", at: "2026-12-17T10:00:00Z", newSinceSeen: false }] }],
  schoolToday: [],
  gallery: [],
  payoffsThisWeek: 1,
  seenAt: null,
};

// Made-up picks for the Jobs tab (step 170); the real ones come from the crew clock.
const MOVES = {
  day: "2026-12-21",
  claudeRuns: 2,
  members: {
    sora: {
      quiet: 5,
      asked: 2,
      moves: [
        { at: "2026-12-21T10:15:00Z", move: "round:boxcutter", words: "Improvement round in boxcutter", why: "The empty state still looks unfinished to me.", status: "waiting" },
        { at: "2026-12-21T09:00:00Z", move: "study", words: "Study", why: "I want a sharper eye for spacing.", status: "ran" },
      ],
    },
  },
};

// A made-up debrief (step 173); real ones come from the end of a 5-hour window.
const DEBRIEFS = {
  on: true,
  members: {
    sora: [
      {
        id: "sora-1",
        at: "2026-12-21T14:40:00Z",
        said: "I studied spacing and my review of boxcutter went through. Two of my color rules said the same thing, so I made them one.",
        outcome: "changed",
        reason: null,
        better: { was: "Being good at every style.", now: "Matching each project's own style before adding mine." },
        rules: [
          { was: ["Check every color against its background before a screen ships.", "Check text colors on their background."], now: "Check every color on its background before shipping." },
          { was: ["Always start from a mood board."], now: null },
        ],
        putBackAt: null,
        canPutBack: true,
      },
      { id: "sora-0", at: "2026-12-21T09:40:00Z", said: "Quiet stretch. My sheet still fits.", outcome: "kept", reason: null, better: null, rules: [], putBackAt: null, canPutBack: false },
    ],
  },
};

const reactions: unknown[] = [];

async function openStage(page: Page, moves: object = MOVES): Promise<{ problems: string[]; sent: unknown[] }> {
  const sent: unknown[] = [];
  await page.route("**/api/classroom", (route) => route.fulfill({ json: CLASSROOM }));
  await page.route("**/api/whiteboard", (route) => route.fulfill({ json: WHITEBOARD }));
  await page.route("**/api/crew/moves", (route) => route.fulfill({ json: moves }));
  await page.route("**/api/crew/debriefs", (route) => route.fulfill({ json: DEBRIEFS }));
  await page.route("**/api/crew/debriefs/put-back", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { done: true, words: "Put back the way it was." } });
  });
  await page.route("**/api/crew/study-now", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { left: 2, busy: null, inClass: null } });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { started: true, left: 1, words: "Sora is off to class." } });
  });
  await page.route("**/api/hall/react", (route) => {
    reactions.push(route.request().postDataJSON());
    return route.fulfill({ json: { kept: true, to: "Sora" } });
  });
  await page.route("**/api/hall/send", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { sent: true } });
  });
  await page.route("**/api/hall/private-send", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { sent: true } });
  });
  await page.goto(hub.pairLink);
  // The pair link pairs on the door page, then lands on the stage.
  await page.waitForURL(`**${PAGE}`);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`${message.text()} ${message.location().url}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(tags(page)).toHaveCount(10);
  return { problems, sent };
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.STAGE_SHOTS) return;
  await page.waitForTimeout(1800);
  await page.screenshot({ path: join(process.env.STAGE_SHOTS, `${name}.png`) });
}

const tags = (page: Page) => page.locator(".tag[data-agent]");
/** The crew keeps moving a little, so open a member the keyboard way, which always works. */
async function openMember(page: Page, name: string): Promise<void> {
  const tag = tags(page).filter({ hasText: new RegExp(`^${name}$`) });
  await tag.focus();
  await page.keyboard.press("Enter");
}
const panel = (page: Page) => page.locator("#focus");
/** The Hall's name sits on the ground just in front of its steps, so a tap just above it lands on the building. */
const HALL_ABOVE_NAME_PX = 30;

/** Turns the Hall and its crew by hand a few times; at every stop no two shown names touch. */
async function namesNeverTouch(page: Page, size: string): Promise<void> {
  const hall = await page.getByRole("button", { name: "Hall, the whole crew" }).boundingBox();
  expect(hall).not.toBeNull();
  for (const [stop, swipe] of [0, 140, -260].entries()) {
    if (swipe !== 0) {
      const x = hall!.x + hall!.width / 2;
      const y = hall!.y - 20;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + swipe, y, { steps: 8 });
      await page.mouse.up();
    }
    await page.waitForTimeout(1500);
    const shown = await tags(page).evaluateAll((all) =>
      all
        .filter((tag) => Number((tag as HTMLElement).style.opacity) >= 0.3)
        // The words as drawn; the tap boxes around them are bigger and may overlap.
        .map((tag) => {
          const words = document.createRange();
          words.selectNodeContents(tag);
          return { name: tag.textContent, box: words.getBoundingClientRect().toJSON() as DOMRect };
        }),
    );
    expect(shown.length).toBeGreaterThanOrEqual(3);
    const touching: string[] = [];
    shown.forEach((one, index) => {
      for (const other of shown.slice(index + 1)) {
        const a = one.box;
        const b = other.box;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) touching.push(`${one.name} + ${other.name}`);
      }
    });
    expect(touching, `turn ${stop}`).toEqual([]);
    await shoot(page, `${size}-names-${stop}`);
  }
}

test.describe("on a phone", () => {
  test.use({ ...iPhone15 });

  test("the whole crew stands round the Hall with their names, above the projects", async ({ page }) => {
    const { problems } = await openStage(page);
    expect((await tags(page).allTextContents()).sort()).toEqual(CREW);
    // Gathered, not a ring: nobody stands round the back with their name faded out.
    await expect(page.locator(".tag[data-agent].quiet")).toHaveCount(0);
    await expect(page.locator(".label")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Hall, the whole crew" })).toBeVisible();
    await expect(page.locator("#hint")).toHaveText("Swipe to turn · tap anyone");
    await shoot(page, "phone-ring");
    expect(problems).toEqual([]);
  });

  test("tapping a member brings them forward with Talk and Jobs", async ({ page }) => {
    const { problems, sent } = await openStage(page);
    await openMember(page, "Sora");
    await expect(panel(page)).toBeVisible();
    await expect(page.locator("#focus-name")).toHaveText("Sora");
    await expect(page.locator("#focus-role")).toHaveText("Designer");
    await expect(panel(page).getByRole("tab")).toHaveText(["Talk", "Jobs"]);
    await expect(panel(page).getByRole("tab", { name: "Talk" })).toHaveAttribute("aria-selected", "true");
    await expect(panel(page).getByRole("link", { name: "Open full chat" })).toBeVisible();
    await shoot(page, "phone-agent");
    await expect(panel(page).getByPlaceholder("Message Sora", { exact: true })).toBeVisible();

    await panel(page).getByRole("textbox", { name: "Message Sora" }).fill("love the new poster");
    await panel(page).getByRole("button", { name: "Send" }).click();
    await expect(panel(page)).toContainText("Sent.");
    expect(sent).toEqual([{ agent: "sora", text: "love the new poster" }]);

    await panel(page).getByRole("tab", { name: "Jobs" }).click();
    await expect(panel(page)).toContainText("Today");
    await expect(panel(page)).toContainText("Improvement round in boxcutter");
    await expect(panel(page)).toContainText('"The empty state still looks unfinished to me."');
    await expect(panel(page)).toContainText("Waiting its turn");
    await expect(panel(page)).toContainText("Started studying once.");
    await expect(panel(page).getByText("Done", { exact: true })).toHaveCount(0);
    await expect(panel(page)).toContainText("5 quiet ticks, no Claude used · picked with Claude 2 times");
    await shoot(page, "phone-agent-jobs");
    await expect(panel(page)).toContainText("Not on a job right now.");
    await expect(panel(page)).toContainText("Worked on boxcutter");
    await expect(panel(page)).toContainText("Used from school: Five second test · Name the real thing");
    await panel(page).locator(".job.recent").first().scrollIntoViewIfNeeded();
    await shoot(page, "phone-agent-recent");

    // Tapping a move asks them why, in their private chat, with the question ready to send.
    await panel(page).getByRole("button", { name: "Ask why" }).first().click();
    await expect(panel(page).getByRole("tab", { name: "Talk" })).toHaveAttribute("aria-selected", "true");
    await expect(panel(page).getByRole("textbox", { name: "Message Sora" })).toHaveValue('why\'d you pick "Improvement round in boxcutter"?');
    // Keani's question and Sora's answer show in their chat; what's said in the Hall doesn't.
    await page.route("**/api/hall/private", (route) =>
      route.fulfill({
        json: {
          chats: {
            sora: {
              answering: false,
              turns: [
                { who: "you", text: 'why\'d you pick "Improvement round in boxcutter"?', at: "2026-12-21T10:20:00Z" },
                { who: "agent", text: "The empty state still looks unfinished to me.", at: "2026-12-21T10:20:30Z" },
              ],
            },
          },
        },
      }),
    );
    await page.route("**/api/hall", (route) => route.fulfill({ json: { turns: [{ who: "agent", agent: "sora", text: "Said in the Hall.", at: "2026-12-21T10:21:00Z" }] } }));
    await panel(page).getByRole("button", { name: "Send" }).click();
    await expect.poll(() => sent.at(-1)).toEqual({ agent: "sora", text: 'why\'d you pick "Improvement round in boxcutter"?' });
    await expect(panel(page)).not.toContainText("Said in the Hall.");
    // The earlier send above was only answered here, never kept by the hub, so it may still show as on its way.
    await expect(panel(page).locator(".line.you").last()).toContainText('why\'d you pick "Improvement round in boxcutter"?');
    await expect(panel(page).locator(".line.them:not(.thinking)")).toContainText("The empty state still looks unfinished to me.");
    await expect(panel(page)).not.toContainText("ship the fix");
    // Thumbs up and "That's off" work on their lines here too, same as in the Hall.
    await panel(page).getByRole("button", { name: "Good line from Sora" }).click();
    await expect(panel(page)).toContainText("Sent to Sora's training");
    expect(reactions.at(-1)).toMatchObject({ agent: "sora", reaction: "up", line: "The empty state still looks unfinished to me.", private: true });
    await panel(page).getByRole("tab", { name: "Jobs" }).click();

    await panel(page).getByRole("button", { name: "Close" }).click();
    await expect(panel(page)).toBeHidden();
    await expect(tags(page).first()).toHaveCSS("pointer-events", "auto");
    expect(problems).toEqual([]);
  });

  test("Jobs shows their debrief, what it changed on their sheet, and puts it back", async ({ page }) => {
    const { problems, sent } = await openStage(page);
    await openMember(page, "Sora");
    await panel(page).getByRole("tab", { name: "Jobs" }).click();
    await expect(panel(page)).toContainText("Two of my color rules said the same thing");
    await expect(panel(page)).toContainText("3 changes to their sheet");
    await expect(panel(page)).not.toContainText("My sheet still fits.");
    const toggle = panel(page).getByRole("button", { name: "What changed" });
    await toggle.scrollIntoViewIfNeeded();
    await shoot(page, "phone-agent-debrief");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(panel(page)).toContainText("Merged 2 rules into one");
    await expect(panel(page)).toContainText("Matching each project's own style before adding mine.");
    await expect(panel(page)).toContainText("Dropped a rule");
    const back = panel(page).getByRole("button", { name: "Put it back" });
    // The fold has to finish opening before there's anything to scroll to.
    await page.waitForTimeout(500);
    await back.scrollIntoViewIfNeeded();
    await shoot(page, "phone-agent-debrief-open");
    await back.click();
    await expect(panel(page)).toContainText("3 changes to their sheet, put back");
    await expect(back).toHaveCount(0);
    expect(sent.at(-1)).toEqual({ id: "sora-1" });
    await panel(page).getByRole("button", { name: "Show older debriefs" }).click();
    await expect(panel(page)).toContainText("My sheet still fits.");
    expect(problems).toEqual([]);
  });

  test("Jobs says how each one ended, and which is still going (step 189)", async ({ page }) => {
    const job = (hour: string, words: string, over: object) => ({ at: `2026-12-21T${hour}:00Z`, move: "study", words, why: "It was next.", status: "ran", ...over });
    const moves = [
      job("13:00", "Study", { running: true }),
      job("12:00", "Improvement round in boxcutter", { end: { how: "failed", words: "The build stopped on a missing file.", at: "2026-12-21T12:20:00Z" } }),
      job("11:00", "Class", { end: { how: "finished", words: "Learned how to space a list.", at: "2026-12-21T11:15:00Z" } }),
    ];
    const { problems } = await openStage(page, { ...MOVES, members: { sora: { quiet: 0, asked: 0, moves } } });
    await openMember(page, "Sora");
    await panel(page).getByRole("tab", { name: "Jobs" }).click();
    await expect(panel(page)).toContainText("Working now");
    await expect(panel(page)).toContainText("The build stopped on a missing file.");
    await expect(panel(page)).toContainText("FinishedLearned how to space a list.");
    await expect(panel(page)).toContainText("Didn't finishThe build stopped on a missing file.");
    await panel(page).getByText("The build stopped on a missing file.").scrollIntoViewIfNeeded();
    await shoot(page, "phone-agent-ends");
    expect(problems).toEqual([]);
  });

  test("the Classroom shows how each one's last class went (step 189)", async ({ page }) => {
    const { problems } = await openStage(page);
    const last = (over: object) => ({ at: "2026-12-21T09:00:00Z", saved: true, title: null, learned: null, made: [], why: null, ...over });
    const [sora] = CLASSROOM.crew;
    const crew = [
      { ...sora, lastClass: last({ title: "Line up the left edges first", learned: "People read a list down its left edge, so that edge has to be straight.", made: ["Settings redraw"] }) },
      { ...sora, name: "hexx", lastClass: last({ saved: false, why: "Claude's limit ran out before the class was over." }) },
    ];
    await page.route("**/api/classroom", (route) => route.fulfill({ json: { crew } }));
    await page.getByRole("button", { name: "Classroom, training" }).click();
    await expect(panel(page).locator('.class-person[data-agent="sora"]')).toContainText("Last class: Line up the left edges first");
    await expect(panel(page).locator('.class-person[data-agent="hexx"]')).toContainText("Last class: Nothing saved");
    await shoot(page, "phone-classroom-last");
    await panel(page).locator('.class-person[data-agent="sora"]').click();
    await expect(panel(page).locator(".last-class")).toContainText("that edge has to be straight.");
    await expect(panel(page).locator(".last-class")).toContainText("Made: Settings redraw");
    await shoot(page, "phone-classroom-person-last");
    await panel(page).getByRole("button", { name: "Everyone" }).click();
    await panel(page).locator('.class-person[data-agent="hexx"]').click();
    await expect(panel(page).locator(".last-class")).toContainText("Claude's limit ran out before the class was over.");
    expect(problems).toEqual([]);
  });

  test("the Classroom shows the whole crew, and a tap opens one person's progress", async ({ page }) => {
    const { problems, sent } = await openStage(page);
    await page.getByRole("button", { name: "Classroom, training" }).click();
    await expect(page.locator("#focus-name")).toHaveText("Classroom");
    await expect(panel(page).locator(".class-person")).toHaveCount(10);
    const sora = panel(page).locator('.class-person[data-agent="sora"]');
    await expect(sora).toContainText("Level 2 · getting better ↑");
    await expect(sora).toContainText("Design screens people get at a glance");
    await expect(sora).toContainText("2/4");
    // Someone with no record says so; nothing is made up for them.
    await expect(panel(page).locator('.class-person[data-agent="neo"]')).toContainText("Not in class yet");
    await shoot(page, "phone-classroom");

    await sora.click();
    await expect(panel(page).getByRole("heading", { name: "Sora" })).toBeVisible();
    await expect(panel(page)).toContainText("Designer · Level 2 · getting better ↑");
    await expect(panel(page)).toContainText("Getting better");
    await expect(panel(page)).toContainText("First poster → Glass poster");
    await expect(panel(page)).toContainText("Next checkpoint Dec 20");
    await expect(panel(page)).toContainText("2 left today · uses your Claude plan");
    await shoot(page, "phone-classroom-person");
    // Step 174: this sends just this member to class, then greys out.
    await panel(page).getByRole("button", { name: "Send Sora to class" }).click();
    await expect(panel(page)).toContainText("Sora is in class right now.");
    await expect(panel(page).getByRole("button", { name: "Send Sora to class" })).toBeDisabled();
    expect(sent).toEqual([{ member: "sora" }]);

    // Back on the list, whoever's in class is on top.
    await panel(page).getByRole("button", { name: "Everyone" }).click();
    await expect(panel(page).locator(".class-person").first()).toContainText("In class now");
    await expect(panel(page).locator(".class-person").first()).toHaveAttribute("data-agent", "sora");
    expect(problems).toEqual([]);
  });

  test("the hall gathers the whole crew with the group chat, and Escape sends them back", async ({ page }) => {
    const { problems, sent } = await openStage(page);
    await page.getByRole("button", { name: "Hall, the whole crew" }).click();
    await expect(page.locator("#focus-name")).toHaveText("Hall");
    await expect(page.locator("#focus-role")).toHaveText("The whole crew");
    // The Hall has no member tabs (Talk, Jobs), just its own Crew and Desk switch, opening on the crew's chat.
    await expect(panel(page).getByRole("tab")).toHaveText(["Crew", "Desk"]);
    await expect(panel(page).getByRole("tab", { name: "Crew" })).toHaveAttribute("aria-selected", "true");
    await expect(panel(page).getByRole("button", { name: "Add a video or picture" })).toBeVisible();
    await panel(page).getByRole("textbox", { name: "Message the crew" }).fill("standup in five");
    await panel(page).getByRole("button", { name: "Send" }).click();
    await expect(panel(page)).toContainText("Sent.");
    expect(sent).toEqual([{ text: "standup in five" }]);
    await shoot(page, "phone-hall");
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    expect(problems).toEqual([]);
  });

  test("tapping the Hall building opens the Hall", async ({ page }) => {
    // Held still, so nobody wanders in front of the door while it's tapped.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { problems } = await openStage(page);
    const name = await page.getByRole("button", { name: "Hall, the whole crew" }).boundingBox();
    expect(name).not.toBeNull();
    await shoot(page, "phone-hall-building");
    await page.mouse.click(name!.x + name!.width / 2, name!.y - HALL_ABOVE_NAME_PX);
    await expect(page.locator("#focus-name")).toHaveText("Hall");
    await expect(page.locator("#focus-role")).toHaveText("The whole crew");
    expect(problems).toEqual([]);
  });

  test("tapping a standee itself opens them too", async ({ page }) => {
    await openStage(page);
    // Read where everyone stands once the stage is shown: while it's still opening, the bodies are still arriving.
    await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 15_000 });
    // The frontmost name sits lowest; the body is just above it.
    const front = await tags(page).evaluateAll((all) =>
      all
        .filter((tag) => Number(getComputedStyle(tag).opacity) > 0.9)
        .map((tag) => ({ name: tag.textContent ?? "", box: tag.getBoundingClientRect() }))
        .sort((one, other) => other.box.top - one.box.top)
        .map(({ name, box }) => ({ name, x: box.left + box.width / 2, y: box.top + box.height / 2 - 40 }))[0],
    );
    await page.mouse.click(front.x, front.y);
    await expect(panel(page)).toBeVisible();
    await expect(page.locator("#focus-name")).toHaveText(front.name);
  });
});

test.describe("on a phone, quieter cases", () => {
  test.use({ ...iPhone15 });

  test("every member's Talk shows Keani's questions to them, their answers, and the thumbs", async ({ page }) => {
    const members = ["Benjamin", "Big Bro", "C", "Hexx", "Jig", "Mars", "Maya", "Mello", "Neo", "Sora"];
    const idOf = (name: string) => (name === "C" ? "carmina" : name.toLowerCase().replace(/ /g, "-"));
    await page.route("**/api/hall/private", (route) =>
      route.fulfill({
        json: {
          chats: Object.fromEntries(
            members.map((name) => [
              idOf(name),
              {
                answering: false,
                turns: [
                  { who: "you", text: `question for ${name}?`, at: "2026-12-21T10:00:00Z" },
                  { who: "agent", text: `Answer from ${name}.`, at: "2026-12-21T10:01:00Z" },
                ],
              },
            ]),
          ),
        },
      }),
    );
    const { problems } = await openStage(page);
    for (const name of members) {
      await openMember(page, name);
      await expect(page.locator("#focus-name")).toHaveText(name);
      await panel(page).getByRole("tab", { name: "Talk" }).click();
      await expect(panel(page).locator(".line.you")).toHaveText([new RegExp(`question for ${name}\\?`)]);
      await expect(panel(page).locator(".line.them")).toHaveCount(1);
      await expect(panel(page).locator(".line.them")).toContainText(`Answer from ${name}.`);
      await expect(panel(page).getByRole("button", { name: `Good line from ${name}` })).toBeVisible();
      await expect(panel(page).getByRole("button", { name: "That's off" })).toBeVisible();
      await expect(panel(page).getByRole("textbox", { name: `Message ${name}` })).toBeVisible();
      await panel(page).getByRole("button", { name: "Close" }).click();
      await expect(panel(page)).toBeHidden();
    }
    expect(problems).toEqual([]);
  });

  test("a sent line shows at once in Talk, with Sora thinking behind it", async ({ page }) => {
    const { problems, sent } = await openStage(page);
    await openMember(page, "Sora");
    await panel(page).getByRole("tab", { name: "Talk" }).click();
    const field = panel(page).getByRole("textbox", { name: "Message Sora" });
    await field.fill("how's the poster going?");
    // From here the hub has kept the line, so a read in between shows its own copy.
    await page.route("**/api/hall/private", (route) => route.fulfill({ json: { chats: { sora: { answering: true, turns: [{ who: "you", text: "how's the poster going?", at: new Date().toISOString() }] } } } }));
    await panel(page).getByRole("button", { name: "Send" }).click();
    await expect.poll(() => sent.at(-1)).toEqual({ agent: "sora", text: "how's the poster going?" });
    await expect(panel(page).locator(".line.you").last()).toHaveText(/how's the poster going\?/);
    await expect(panel(page).locator(".line.them.thinking")).toBeVisible();
    await expect(panel(page).locator(".line.thinking")).toHaveAttribute("role", "status");
    // The keyboard stays up, and the hub's copy takes the place of the one shown on send.
    await expect(field).toBeFocused();
    await page.waitForTimeout(2200);
    await expect(panel(page).locator(".line.you")).toHaveCount(1);
    await expect(panel(page).locator(".line.you")).toHaveText(/how's the poster going\?/);
    await expect(panel(page).locator(".line.them.thinking")).toHaveCount(1);
    await shoot(page, "talk-thinking");
    expect(problems).toEqual([]);
  });

  test("a video goes along with a message to a crew member", async ({ page }) => {
    const VIDEO_ID = "11111111-1111-4111-8111-111111111111";
    const added = { id: VIDEO_ID, kind: "video", seconds: 39 };
    let release = () => {};
    await page.route("**/api/chat-media/add", async (route) => {
      await new Promise<void>((go) => (release = go));
      await route.fulfill({ json: { attached: added } });
    });
    const still = process.env.STAGE_STILL ? readFileSync(process.env.STAGE_STILL) : Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
    await page.route(`**/api/chat-media/${VIDEO_ID}.jpg`, (route) => route.fulfill({ body: still, contentType: process.env.STAGE_STILL ? "image/jpeg" : "image/gif" }));
    await page.route("**/api/hall/private", (route) => route.fulfill({ json: { chats: {} } }));
    const { problems, sent } = await openStage(page);
    await openMember(page, "Mars");
    await panel(page).getByRole("tab", { name: "Talk" }).click();
    const add = panel(page).getByRole("button", { name: "Add a video or picture" });
    const chip = panel(page).locator(".attach-chip");
    const field = panel(page).getByRole("textbox", { name: "Message Mars" });
    const send = panel(page).getByRole("button", { name: "Send" });
    const pick = async () => {
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), add.click()]);
      await chooser.setFiles({ name: "ad.mp4", mimeType: "video/mp4", buffer: Buffer.from("a video") });
    };
    await expect(chip).toBeHidden();
    const { width, height } = (await add.boundingBox())!;
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);

    // Taken off while it's still on its way: nothing is left of it.
    await pick();
    await expect(chip).toContainText("Sending it over…");
    await panel(page).getByRole("button", { name: "Take it off" }).click();
    await expect(chip).toBeHidden();

    await pick();
    await field.fill("love how clear this is, how do we do it?");
    await send.click();
    await expect(panel(page)).toContainText("Still sending it over. One moment.");
    await expect(field).toHaveValue("love how clear this is, how do we do it?");
    release();
    await expect(chip).toContainText("They'll see it, but can't hear it.");
    await expect(panel(page)).not.toContainText("Still sending it over.");
    await expect(chip).toContainText("▶ 0:39");
    await shoot(page, "attach-ready");
    await field.fill("");
    await send.click();
    await expect(panel(page)).toContainText("Say something about it first.");
    // A redraw from the next read keeps what was picked.
    await page.waitForTimeout(2200);
    await expect(chip).toContainText("They'll see it");
    expect(sent).toEqual([]);

    await field.fill("love how clear this is, how do we do it?");
    await page.route("**/api/hall/private", (route) => route.fulfill({ json: { chats: { mars: { answering: true, turns: [{ who: "you", text: "love how clear this is, how do we do it?", attached: added, at: new Date().toISOString() }] } } } }));
    await send.click();
    await expect.poll(() => sent.at(-1)).toEqual({ agent: "mars", text: "love how clear this is, how do we do it?", attached: VIDEO_ID });
    await expect(chip).toBeHidden();
    await expect(panel(page).locator(".line.you").getByAltText("The video you added")).toBeVisible();
    await page.waitForTimeout(2200);
    await expect(panel(page).locator(".line.you")).toHaveCount(1);
    await expect(panel(page).locator(".line.you")).toContainText("▶ 0:39");
    await shoot(page, "attach-sent");
    expect(problems).toEqual([]);
  });

  test("a video that can't go in says why, and the message still can", async ({ page }) => {
    await page.route("**/api/chat-media/add", (route) => route.fulfill({ json: { reason: "Only a video or a picture can go in here." } }));
    const { sent } = await openStage(page);
    await openMember(page, "Mars");
    await panel(page).getByRole("tab", { name: "Talk" }).click();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), panel(page).getByRole("button", { name: "Add a video or picture" }).click()]);
    await chooser.setFiles({ name: "notes.mp4", mimeType: "video/mp4", buffer: Buffer.from("not a video") });
    await expect(panel(page)).toContainText("Only a video or a picture can go in here.");
    await panel(page).getByRole("textbox", { name: "Message Mars" }).fill("never mind");
    await panel(page).getByRole("button", { name: "Send" }).click();
    await expect.poll(() => sent.at(-1)).toEqual({ agent: "mars", text: "never mind" });
  });

  test("a reply that never came says why, with no dots left going", async ({ page }) => {
    await page.route("**/api/hall/private", (route) => route.fulfill({ json: { chats: { sora: { answering: false, note: "The reply stopped before it finished.", turns: [{ who: "you", text: "you there?", at: new Date().toISOString() }] } } } }));
    const { problems } = await openStage(page);
    await openMember(page, "Sora");
    await panel(page).getByRole("tab", { name: "Talk" }).click();
    await expect(panel(page)).toContainText("The reply stopped before it finished.");
    await expect(panel(page).locator(".line.thinking")).toHaveCount(0);
    await shoot(page, "talk-stopped");
    expect(problems).toEqual([]);
  });

  test("a private chat stays up when they start a job, and Talk opens the job's thread next time", async ({ page }) => {
    // The stage reads the houses again every 30 seconds; here every second, so the test needn't sit and wait.
    await page.addInitScript(() => {
      const real = window.setInterval.bind(window);
      window.setInterval = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => real(run, ms === 30_000 ? 1000 : ms, ...rest)) as typeof window.setInterval;
    });
    await page.route("**/api/hall/private", (route) =>
      route.fulfill({
        json: { chats: { sora: { answering: false, turns: [{ who: "you", text: "just between us", at: "2026-12-21T10:00:00Z" }, { who: "agent", text: "My lips are sealed.", at: "2026-12-21T10:01:00Z" }] } } },
      }),
    );
    const { problems, sent } = await openStage(page);
    const toTheJob: unknown[] = [];
    await page.route("**/api/houses/boxcutter/send", (route) => {
      toTheJob.push(route.request().postDataJSON());
      return route.fulfill({ json: { sent: true } });
    });
    await openMember(page, "Sora");
    await expect(panel(page)).toContainText("My lips are sealed.");

    // Sora picks up a job while the chat is open: the next reads of the houses say so.
    let readsOnJob = 0;
    await page.route("**/api/houses", async (route) => {
      const answer = await route.fetch();
      const { houses, ...rest } = await answer.json();
      const onJob = houses.map((house: { project: string }) => (house.project === "boxcutter" ? { ...house, answering: { agent: "sora", display: "Sora" } } : house));
      expect(onJob.some((house: { answering?: { agent?: string } | null }) => house.answering?.agent === "sora")).toBe(true);
      await route.fulfill({ json: { ...rest, houses: onJob } });
      readsOnJob += 1;
    });
    await page.route("**/api/houses/boxcutter", (route) =>
      route.fulfill({ json: { project: "boxcutter", running: true, answering: { agent: "sora", display: "Sora" }, turns: [{ who: "agent", agent: "sora", text: "On the cover now.", at: "2026-12-21T10:05:00Z" }] } }),
    );
    await expect.poll(() => readsOnJob, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
    await expect(panel(page)).toContainText("My lips are sealed.");
    await expect(panel(page)).not.toContainText("On the cover now.");
    await shoot(page, "talk-private-on-job");
    await panel(page).getByRole("tab", { name: "Talk" }).click();
    await expect(panel(page)).toContainText("My lips are sealed.");

    // What's typed now still goes to Sora alone.
    await panel(page).getByRole("textbox", { name: "Message Sora" }).fill("still just us?");
    await panel(page).getByRole("button", { name: "Send" }).click();
    await expect.poll(() => sent.at(-1)).toEqual({ agent: "sora", text: "still just us?" });
    expect(toTheJob).toEqual([]);

    // Leaving and coming back opens the job's thread.
    await panel(page).getByRole("tab", { name: "Jobs" }).click();
    await expect(panel(page)).not.toContainText("Not on a job right now.");
    await panel(page).getByRole("tab", { name: "Talk" }).click();
    await expect(panel(page)).toContainText("On the cover now.");
    await expect(panel(page)).not.toContainText("My lips are sealed.");
    expect(problems).toEqual([]);
  });

  test("someone waiting on Keani glows warm by the Hall and says so in Talk", async ({ page }) => {
    await page.route("**/api/asks", (route) =>
      route.fulfill({ json: { asks: [{ project: "boxcutter", askId: "a1", from: "Sora", title: "Pick a cover", fullText: "Which cover?", waitedMs: 60_000, isUrgent: false, choices: [] }] } }),
    );
    const { problems } = await openStage(page);
    await expect(tags(page).filter({ hasText: /^Sora$/ })).toHaveClass(/waiting/);
    await expect(tags(page).filter({ hasText: /^Hexx$/ })).not.toHaveClass(/waiting/);
    await shoot(page, "phone-waiting");
    await openMember(page, "Sora");
    await expect(panel(page).locator(".need")).toContainText("Pick a cover");
    await expect(panel(page).locator(".need")).toHaveAttribute("href", "?open=boxcutter");
    expect(problems).toEqual([]);
  });

  test("no two crew names ever sit on top of each other", async ({ page }) => {
    const { problems } = await openStage(page);
    await namesNeverTouch(page, "phone");
    expect(problems).toEqual([]);
  });

  test("with reduced motion the crew and the projects hold still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openStage(page);
    const placed = () => page.locator(".tag, .label").evaluateAll((all) => all.map((tag) => (tag as HTMLElement).style.transform).join("|"));
    // Names are measured again once the web font lands, and a name nudged clear of a neighbour moves with that.
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const before = await placed();
    await page.waitForTimeout(1200);
    expect(await placed()).toBe(before);
  });
});

test.describe("on a Mac", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the Hall, the whole crew and every project name fit the wide screen", async ({ page }) => {
    const { problems } = await openStage(page);
    await expect(page.locator(".tag.quiet")).toHaveCount(0);
    for (const tag of [...(await page.locator(".tag").all()), ...(await page.locator(".label").all())]) {
      const box = await tag.boundingBox();
      expect(box !== null && box.x > 0 && box.x + box.width < 1440 && box.y > 50 && box.y + box.height < 900).toBe(true);
    }
    await shoot(page, "mac-ring");
    await openMember(page, "Hexx");
    await expect(page.locator("#focus-name")).toHaveText("Hexx");
    const box = await panel(page).boundingBox();
    expect(box !== null && box.width <= 520 && box.y + box.height <= 900).toBe(true);
    await shoot(page, "mac-agent");
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    await page.getByRole("button", { name: "Hall, the whole crew" }).click();
    await expect(page.locator("#focus-name")).toHaveText("Hall");
    await shoot(page, "mac-hall");
    expect(problems).toEqual([]);
  });

  test("no two crew names ever sit on top of each other", async ({ page }) => {
    const { problems } = await openStage(page);
    await namesNeverTouch(page, "mac");
    expect(problems).toEqual([]);
  });
});
