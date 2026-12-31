import { expect, test, type Locator, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { fromNow, madeUpPost, openPosts, stubPosts, type PhonePost } from "./posts-kit";

// Answering one post (step 186): the bar under it, every way an answer can end, and nothing said that isn't so.
let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());
test.use({ ...iPhone15 });
test.beforeEach(() => test.setTimeout(90_000));

const NOTE = "Lose the last line.";

const foot = (page: Page) => page.locator(".posts-foot");
const press = (page: Page, name: string) => foot(page).getByRole("button", { name, exact: true }).click();
const buttons = (page: Page) => foot(page).getByRole("button");
const box = (page: Page) => foot(page).getByRole("textbox", { name: "What should Mars change?" });

type Reply = Parameters<typeof stubPosts>[2];
type Opening = { still?: boolean; clock?: boolean };

async function open(page: Page, post: PhonePost, reply?: Reply, { still = true, clock = false }: Opening = {}) {
  if (clock) await page.clock.install();
  const state = await stubPosts(page, [post], reply);
  await openPosts(page, hub, { ref: `boxcutter/${post.id}`, still });
  await expect(page.locator(".posts-one")).toHaveCount(1);
  return state;
}

/** Back to the list, then into the same post again. */
async function leaveAndComeBack(page: Page) {
  await page.getByRole("button", { name: "Posts", exact: true }).click();
  await expect(foot(page)).toHaveCount(0);
  await page.locator(".posts-row").click();
}

/** The iPhone's keyboard covers the page without making it smaller: only the visible part shrinks. */
async function raiseKeyboard(page: Page, visibleHeight: number) {
  await page.evaluate((height) => {
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: () => height });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, visibleHeight);
}

const becomes = (state: string, over: Partial<PhonePost> = {}): Reply => (_answer, all) => {
  all.posts = all.posts.map((post) => ({ ...post, state, ...over }));
  return { outcome: "accepted", words: "Done." };
};
const says = (outcome: string, words: string, status = 200): Reply => () => ({ status, outcome, words });
const never: Reply = () => new Promise<never>(() => {});
const scheduled = () => madeUpPost("kettle", { state: "scheduled" });

test("OK: one tap sends one answer, and it shows as OK'd once the post says so", async ({ page }) => {
  const state = await open(page, madeUpPost("kettle"), becomes("scheduled"));
  await expect(foot(page)).toContainText("It only goes out if you OK it.");
  await foot(page).getByRole("button", { name: "OK, post it" }).evaluate((ok: HTMLButtonElement) => {
    ok.click();
    ok.click();
  });
  await expect(foot(page)).toContainText("You OK'd it");
  await expect(foot(page)).toContainText(/Goes out .+, \d+(:\d\d)?[ap]m\./);
  expect(state.answers).toEqual([{ project: "boxcutter", id: "kettle", version: "v1", choice: "ok" }]);
  await expect(foot(page).getByRole("button", { name: "Pull it" })).toBeFocused();
});

test("while an OK is on its way everything is locked, and it says so after a second and after ten", async ({ page }) => {
  await open(page, madeUpPost("kettle"), never, { clock: true });
  await press(page, "OK, post it");
  await expect(foot(page).locator(".posts-sending")).toHaveText("OK, post it");
  for (const each of await buttons(page).all()) await expect(each).toBeDisabled();
  await page.clock.fastForward(1_100);
  await expect(foot(page)).toContainText("Telling BoxCutter…");
  await page.clock.fastForward(9_000);
  await expect(foot(page)).toContainText("Still trying…");
  await expect(foot(page)).not.toContainText("You OK'd it");
});

test("no reply in 20 seconds: the post is read again, and only then is it lost", async ({ page }) => {
  const state = await open(page, madeUpPost("kettle"), never, { clock: true });
  await press(page, "OK, post it");
  const readsBefore = state.reads;
  await page.clock.fastForward(20_100);
  await expect(foot(page).getByRole("alert")).toContainText("I can't tell if your OK reached BoxCutter.");
  expect(state.reads).toBeGreaterThan(readsBefore);
  await expect(buttons(page)).toHaveText(["Try again", "Change this"]);
});

test("a lost OK that landed anyway shows as OK'd", async ({ page }) => {
  await open(page, madeUpPost("kettle"), (_answer, all) => {
    all.posts = [scheduled()];
    return "drop";
  });
  await press(page, "OK, post it");
  await expect(foot(page)).toContainText("You OK'd it");
});

test("a dropped OK can be tried again with the same version", async ({ page }) => {
  let tries = 0;
  const state = await open(page, madeUpPost("kettle"), (answer, all) => {
    tries += 1;
    return tries === 1 ? "drop" : becomes("scheduled")!(answer, all);
  });
  await press(page, "OK, post it");
  await expect(foot(page).getByRole("alert")).toBeVisible();
  await press(page, "Try again");
  await expect(foot(page)).toContainText("You OK'd it");
  expect(state.answers[1]).toEqual(state.answers[0]);
});

test("BoxCutter's no is shown in its own words, and the OK can be tapped again", async ({ page }) => {
  const words = "The clip is still on its way up to Buffer. Tap OK again in a minute or two.";
  let isUp = false;
  const state = await open(page, madeUpPost("kettle"), (answer, all) => (isUp ? becomes("scheduled")!(answer, all) : { outcome: "refused", words }));
  await press(page, "OK, post it");
  await expect(foot(page).getByRole("alert")).toHaveText(`BoxCutter couldn't do it${words}`);
  await expect(buttons(page)).toHaveText(["OK, post it", "Change this"]);
  isUp = true;
  await press(page, "OK, post it");
  await expect(foot(page)).toContainText("You OK'd it");
  expect(state.answers[1]).toEqual(state.answers[0]);
});

test("the hub's own no isn't put on BoxCutter, and leads to the post as it is now", async ({ page }) => {
  const words = "This post changed since you opened it. Have a look again.";
  const state = await open(page, madeUpPost("kettle"), (answer, all) => {
    if (answer.version === "v2") return becomes("scheduled")!(answer, all);
    all.posts = [madeUpPost("kettle", { version: "v2" })];
    return { status: 409, outcome: "not_sent", words };
  });
  await press(page, "OK, post it");
  await expect(foot(page).getByRole("alert")).toContainText(words);
  await expect(foot(page)).not.toContainText("BoxCutter couldn't do it");
  await press(page, "See where it is");
  await press(page, "OK, post it");
  await expect(foot(page)).toContainText("You OK'd it");
  expect(state.answers.map(({ version }) => version)).toEqual(["v1", "v2"]);
});

test("an OK that never reached BoxCutter can be tried again", async ({ page }) => {
  await open(page, madeUpPost("kettle"), says("unreachable", "Couldn't get through, so your OK wasn't sent. Try again.", 503));
  await press(page, "OK, post it");
  await expect(foot(page).getByRole("alert")).toContainText("your OK wasn't sent");
  await expect(buttons(page)).toHaveText(["Try again", "Change this"]);
});

test("accepted, but the post can't be read again: BoxCutter's own words, no made-up day", async ({ page }) => {
  await open(page, madeUpPost("kettle"), (_answer, all) => {
    Object.assign(all, { unreachable: ["boxcutter"] });
    return { outcome: "accepted", words: "It's in the queue." };
  });
  await press(page, "OK, post it");
  await expect(foot(page)).toContainText("It's in the queue.");
  await expect(foot(page)).not.toContainText("Goes out");
  await expect(buttons(page)).toHaveText(["See where it is"]);
});

test("a note goes to Mars once, trimmed, and shows as changing", async ({ page }) => {
  const state = await open(page, madeUpPost("kettle"), becomes("changing", { note: NOTE }));
  await press(page, "Change this");
  await expect(box(page)).toBeFocused();
  const sendIt = foot(page).getByRole("button", { name: "Send to Mars" });
  await expect(sendIt).toBeDisabled();
  await box(page).fill("   ");
  await expect(sendIt).toBeDisabled();
  await box(page).fill(`${NOTE}  `);
  await sendIt.click();
  await expect(foot(page)).toContainText(`You said: “${NOTE}” It won't go out until you see it again.`);
  expect(state.answers).toEqual([{ project: "boxcutter", id: "kettle", version: "v1", choice: "change", note: NOTE }]);
});

const working = (over: object = {}) => ({ state: "working" as const, who: "Mars", note: NOTE, step: "looking" as const, doing: null, minutes: 0, ...over });
const steps = (page: Page) => foot(page).locator(".fix-steps li");
const sentBack = (change: PhonePost["change"]) => madeUpPost("kettle", { state: "changing", note: NOTE, change });

test("Send to Mars: she shows as on it, her steps move by themselves, and the new version says which note it answers", async ({ page }) => {
  const state = await open(page, madeUpPost("kettle"), becomes("changing", { note: NOTE, change: working() }));
  await press(page, "Change this");
  await expect(foot(page)).toContainText("She starts right away, on your Claude plan.");
  await box(page).fill(NOTE);
  await press(page, "Send to Mars");
  await expect(foot(page)).toContainText(`Mars is on itYou said: “${NOTE}” It won't go out until you see it again.`);
  await expect(steps(page)).toHaveText(["Reading", "Rewriting", "Checking", "Ready"]);
  await expect(foot(page).locator(".now")).toHaveText("Reading");
  await expect(foot(page)).toContainText("Just started.");

  state.posts = [sentBack(working({ step: "building", doing: "Writing it shorter", minutes: 2 }))];
  await expect(foot(page).locator(".now")).toHaveText("Rewriting", { timeout: 10_000 });
  await expect(foot(page).locator(".done")).toHaveText(["Reading"]);
  await expect(foot(page)).toContainText("2 min so far. Writing it shorter");
  await page.screenshot({ path: process.env.POSTS_SHOTS ? `${process.env.POSTS_SHOTS}/working.png` : test.info().outputPath("working.png") });

  state.posts = [madeUpPost("kettle", { version: "v2", change: { state: "done", note: NOTE } })];
  await expect(foot(page)).toContainText(`Changed after your note“${NOTE}” It only goes out if you OK it.`, { timeout: 10_000 });
  await expect(buttons(page)).toHaveText(["OK, post it", "Change this"]);
});

test("Mars stuck: says why, and Try again starts her with the same note", async ({ page }) => {
  const state = await open(page, sentBack({ state: "stuck", who: "Mars", note: NOTE, why: "She ran out of time before she finished." }));
  await expect(foot(page).getByRole("alert")).toHaveText("Mars got stuckShe ran out of time before she finished. It won't go out until you see it again.");
  await expect(buttons(page)).toHaveText(["Try again", "Say it differently"]);
  await page.screenshot({ path: process.env.POSTS_SHOTS ? `${process.env.POSTS_SHOTS}/stuck.png` : test.info().outputPath("stuck.png") });
  state.onStart = () => {
    state.posts = [sentBack(working())];
    return { outcome: "started", words: "" };
  };
  await press(page, "Try again");
  await expect(foot(page)).toContainText("Mars is on it");
  expect(state.starts).toEqual([{ project: "boxcutter", id: "kettle", version: "v1" }]);
});

test("Mars stuck: the note can be said differently, and stays there when it doesn't get through", async ({ page }) => {
  const state = await open(page, sentBack({ state: "stuck", who: "Mars", note: NOTE, why: "That needs a new clip." }));
  await press(page, "Say it differently");
  await expect(box(page)).toHaveValue(NOTE);
  await box(page).fill("Just make it shorter.");
  state.onStart = () => "drop";
  await press(page, "Send to Mars");
  await expect(foot(page).getByRole("alert")).toContainText("That didn't get through");
  await expect(box(page)).toHaveValue("Just make it shorter.");
  state.onStart = () => {
    state.posts = [sentBack(working({ note: "Just make it shorter." }))];
    return { outcome: "started", words: "" };
  };
  await press(page, "Try again");
  await expect(foot(page)).toContainText("Mars is on itYou said: “Just make it shorter.”");
  expect(state.starts.at(-1)).toEqual({ project: "boxcutter", id: "kettle", version: "v1", note: "Just make it shorter." });
  expect(state.answers).toEqual([]);
});

test("sent back but never started: says so, and Start Mars starts her", async ({ page }) => {
  const state = await open(page, sentBack({ state: "not started", note: NOTE }));
  await expect(foot(page)).toContainText("Mars hasn't started");
  state.onStart = () => ({ outcome: "not_started", words: "This post changed since you opened it. Have a look again." });
  await press(page, "Start Mars");
  await expect(foot(page).getByRole("alert")).toHaveText("Mars didn't startThis post changed since you opened it. Have a look again.");
  state.onStart = () => {
    state.posts = [sentBack(working())];
    return { outcome: "started", words: "" };
  };
  await press(page, "Try again");
  await expect(foot(page)).toContainText("Mars is on it");
});

test("a half-typed note survives Never mind, coming back, and an error", async ({ page }) => {
  const post = madeUpPost("kettle");
  await open(page, post, says("no_answer", "No answer came back. Your note is saved here. Try again."));
  await press(page, "Change this");
  await box(page).fill(NOTE);
  await press(page, "Never mind");
  await press(page, "Change this");
  await expect(box(page)).toHaveValue(NOTE);
  await leaveAndComeBack(page);
  await press(page, "Change this");
  await expect(box(page)).toHaveValue(NOTE);
  await press(page, "Send to Mars");
  await expect(foot(page).getByRole("alert")).toContainText("No answer came back.");
  await expect(box(page)).toHaveValue(NOTE);
  await expect(buttons(page)).toHaveText(["Try again", "Never mind"]);
});

test("leaving while an OK is on its way and coming back doesn't offer a second one", async ({ page }) => {
  const post = madeUpPost("kettle");
  let land = () => {};
  const landed = new Promise<void>((done) => (land = done));
  const state = await open(page, post, async (answer, all) => {
    await landed;
    return becomes("scheduled")!(answer, all);
  });
  await press(page, "OK, post it");
  await leaveAndComeBack(page);
  await expect(foot(page).getByRole("button", { name: "OK, post it" })).toBeDisabled();
  await expect(foot(page).getByRole("button", { name: "Change this" })).toBeDisabled();
  land();
  await expect(foot(page)).toContainText("You OK'd it");
  expect(state.answers).toHaveLength(1);
});

test("a pull takes two taps, and a double tap can't do it", async ({ page }) => {
  const state = await open(page, scheduled(), becomes("pulled"));
  await foot(page).getByRole("button", { name: "Pull it" }).dblclick();
  expect(state.answers).toEqual([]);
  if (await foot(page).getByRole("button", { name: "Pull it", exact: true }).isVisible()) await press(page, "Pull it");
  await expect(foot(page)).toContainText("Pull this post?");
  await press(page, "Yes, pull it");
  await expect(foot(page)).toContainText("You pulled it");
  await expect(page.locator(".posts-one")).toHaveClass(/posts-off/);
  expect(state.answers.map(({ choice }) => choice)).toEqual(["pull"]);
});

test("a refused pull never looks pulled, and shows where the post is", async ({ page }) => {
  await open(page, scheduled(), (_answer, all) => {
    all.posts = [madeUpPost("kettle", { state: "out" })];
    return { outcome: "refused", words: "It's already going out." };
  });
  await press(page, "Pull it");
  await press(page, "Yes, pull it");
  await expect(foot(page).getByRole("alert")).toHaveText("BoxCutter couldn't do itIt's already going out.");
  await expect(page.locator(".posts-one")).not.toHaveClass(/posts-off/);
  await press(page, "See where it is");
  await expect(foot(page)).toHaveCount(0);
});

test("a pull without an answer says so, and can be tried again or left", async ({ page }) => {
  await open(page, scheduled(), says("no_answer", "No answer came back, so I can't tell if it was pulled. Check Buffer's app."));
  await press(page, "Pull it");
  await press(page, "Yes, pull it");
  await expect(foot(page).getByRole("alert")).toContainText("Check Buffer's app.");
  await expect(page.locator(".posts-one")).not.toHaveClass(/posts-off/);
  await expect(buttons(page)).toHaveText(["Try again", "Keep it"]);
  await press(page, "Keep it");
  await expect(foot(page)).toContainText("You OK'd it");
});

const [linkedin, facebook, instagram] = madeUpPost("cup").pages as [PhonePost["pages"][0], PhonePost["pages"][0], PhonePost["pages"][0]];
const turnedDown = { problem: "Signed out." };
const quietEnds: [string, Partial<PhonePost>, string, string[], string | null][] = [
  ["missed", { goesOut: fromNow(-48) }, "It didn't go outThe day passed without your OK.", ["Ask for a new day"], "Can we pick a new day for “The kettle at night”? "],
  ["changing", { state: "changing" }, "Sent back to MarsIt won't go out until you see it again. She can't start on this one from here, so tell Claude it's there.", [], null],
  ["pulled", { state: "pulled" }, "You pulled itIt didn't go out on any page.", [], null],
  ["pulled in Buffer's app", { state: "pulled", note: "It was taken back out in Buffer's app." }, "It was pulledIt was taken back out in Buffer's app.", [], null],
  ["failed", { state: "failed", note: "Buffer was signed out." }, "It didn't go outBuffer was signed out.", ["Tell Mars"], "“The kettle at night” didn't go out. "],
  ["one page failed", { state: "out", pages: [linkedin, { ...facebook, ...turnedDown }, instagram] }, "Facebook didn't take itThe other two went out.", ["Tell Mars"], "“The kettle at night” didn't go out on Facebook. "],
  ["two pages failed", { state: "out", pages: [linkedin, { ...facebook, ...turnedDown }, { ...instagram, ...turnedDown }] }, "Facebook and Instagram didn't take itLinkedIn went out.", ["Tell Mars"], "“The kettle at night” didn't go out on Facebook or Instagram. "],
];
for (const [name, over, words, offered, draft] of quietEnds) {
  test(`${name}: says so and offers only what helps`, async ({ page }) => {
    await open(page, madeUpPost("kettle", over));
    await expect(foot(page).locator(".posts-say")).toHaveText(words);
    await expect(buttons(page)).toHaveText(offered);
    if (draft === null) return;
    await buttons(page).click();
    await expect(page.getByRole("tab", { name: "Talk" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("textbox", { name: "Message Mars" })).toHaveValue(draft);
  });
}

const goingNowhere = { problem: "It was taken out in Buffer's app." };
const onItsWay: [string, Partial<PhonePost>, RegExp, boolean][] = [
  ["with a note", { note: "The clip here changed after your OK." }, /^You OK'd itGoes out .+\. The clip here changed after your OK\.$/, false],
  ["not on one page", { note: "Not every page.", pages: [linkedin, facebook, { ...instagram, ...goingNowhere }] }, /^Not going out on InstagramGoes out .+ on LinkedIn and Facebook\. It was taken out in Buffer's app\.$/, true],
];
for (const [name, over, words, isBad] of onItsWay) {
  test(`scheduled ${name}: says so before it goes out, and can still be pulled`, async ({ page }) => {
    await open(page, madeUpPost("kettle", { state: "scheduled", ...over }));
    await expect(foot(page).locator(".posts-say")).toHaveText(words);
    await expect(foot(page).locator(".posts-bad")).toHaveCount(isBad ? 1 : 0);
    await expect(buttons(page)).toHaveText(["Pull it"]);
  });
}

test("a page dropping out while the post is open shows up in the bar", async ({ page }) => {
  const state = await open(page, madeUpPost("kettle", { state: "scheduled" }));
  await expect(foot(page)).toContainText("You OK'd it");
  state.posts = [madeUpPost("kettle", { state: "scheduled", pages: [linkedin, facebook, { ...instagram, ...goingNowhere }] })];
  await page.evaluate(() => import("/phone/versions/stage/posts-data.js" as string).then(({ readPosts }) => readPosts({ fresh: true })));
  await expect(foot(page)).toContainText("Not going out on Instagram");
});

test("out everywhere: no bar", async ({ page }) => {
  await open(page, madeUpPost("cup", { state: "out" }));
  await expect(page.locator(".posts-one")).toHaveCount(1);
  await expect(foot(page)).toHaveCount(0);
});

test("an OK is never shown under words that changed meanwhile", async ({ page }) => {
  await open(page, madeUpPost("kettle"), (_answer, all) => {
    all.posts = [madeUpPost("kettle", { version: "v2", title: "The kettle by day" })];
    return "drop";
  });
  await press(page, "OK, post it");
  await expect(foot(page)).toContainText("This post changed");
  await press(page, "See where it is");
  await expect(page.locator(".posts-title")).toHaveText("The kettle by day");
  await expect(foot(page)).toContainText("It only goes out if you OK it.");
});

test("its day passing while it's open takes the OK away", async ({ page }) => {
  const state = await open(page, madeUpPost("kettle", { goesOut: fromNow(1) }), undefined, { clock: true });
  await page.clock.fastForward("03:00:00");
  await expect(foot(page)).toContainText("The day passed without your OK.");
  await expect(buttons(page)).toHaveText(["Ask for a new day"]);
  expect(state.answers).toEqual([]);
});

test("with motion on, the line of light closes before the bar changes", async ({ page }) => {
  await open(page, madeUpPost("kettle"), becomes("scheduled"), { still: false });
  const sawIt = foot(page).evaluate(
    (bar) =>
      new Promise<string>((done) => {
        new MutationObserver(() => {
          if (bar.classList.contains("posts-answered")) done(bar.textContent ?? "");
        }).observe(bar, { attributes: true });
      }),
  );
  await press(page, "OK, post it");
  expect(await sawIt).not.toContain("You OK'd it");
  await expect(foot(page)).toHaveClass("posts-foot posts-new");
});

for (const size of [{ width: 393, height: 852 }, { width: 375, height: 667 }, { width: 844, height: 390 }]) {
  test(`the note fits above the keyboard at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, madeUpPost("kettle"), says("no_answer", "No answer came back. Your note is saved here. Try again."));
    await press(page, "Change this");
    const visible = Math.round(size.height * (size.width > size.height ? 0.48 : 0.6));
    await raiseKeyboard(page, visible);
    await expect(page.locator(".focus.typing")).toHaveCount(1);
    await box(page).fill(NOTE);
    const isAboveKeyboard = async (part: Locator) => {
      await expect(part).toBeVisible();
      await expect.poll(async () => {
        const place = (await part.boundingBox())!;
        return place.y >= 0 && place.y + place.height <= visible;
      }).toBe(true);
    };
    await isAboveKeyboard(box(page));
    for (const name of ["Send to Mars", "Never mind"]) await isAboveKeyboard(foot(page).getByRole("button", { name }));
    await press(page, "Send to Mars");
    await isAboveKeyboard(foot(page).getByRole("alert"));
    await expect(box(page)).toBeFocused();
    await isAboveKeyboard(foot(page).getByRole("button", { name: "Try again" }));
  });
}

test("a picture note carries on with Sora, and he can get stuck and start again (step 192)", async ({ page }) => {
  const state = await open(page, sentBack(working()));
  await expect(foot(page)).toContainText("Mars is on it");
  state.posts = [sentBack(working({ who: "Sora", step: "building", doing: "Moving the lamp, then a test picture", minutes: 12 }))];
  await expect(foot(page)).toContainText("Sora is on it", { timeout: 10_000 });
  await expect(foot(page)).toContainText("12 min so far. A new clip can take an hour. Moving the lamp, then a test picture");
  await expect(steps(page)).toHaveText(["Looking", "Making it", "Checking", "Ready"]);
  await page.screenshot({ path: process.env.POSTS_SHOTS ? `${process.env.POSTS_SHOTS}/sora.png` : test.info().outputPath("sora.png") });
  state.posts = [sentBack({ state: "stuck", who: "Sora", note: NOTE, why: "I need a real photo of the lamp." })];
  await expect(foot(page).getByRole("alert")).toContainText("Sora got stuckI need a real photo of the lamp.", { timeout: 10_000 });
  state.onStart = () => {
    state.posts = [sentBack(working({ who: "Sora" }))];
    return { outcome: "started", words: "" };
  };
  await press(page, "Try again");
  await expect(foot(page)).toContainText("Sora is on it");
  expect(state.starts).toEqual([{ project: "boxcutter", id: "kettle", version: "v1" }]);
});
