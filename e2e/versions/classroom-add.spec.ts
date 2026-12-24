import { expect, test, type Page, type Route } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { PAGE, TAP_PX, watchProblems } from "./stage-kit";

// Keani adds a Classroom test from the app. Every class-tests call is answered here, so no run can start.

let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());

test.use({ ...iPhone15 });
test.beforeEach(() => test.setTimeout(90_000));

type Shown = { id: string; agent: string; ask: string; question: string; output: "text" | "image"; added?: true };
type Match = { id: string; test: string; agent: string; ask: string; question: string; output: "text"; running: boolean; sides: Record<"a" | "b", { done: boolean; text: string | null; image: null; object: null }> };

const BUILT_IN: Shown = { id: "kite-stand", agent: "sora", ask: "make the kite stand nicer", question: "Would you use it?", output: "image" };
const TYPED = "what colour should the kite shop be?";

/** The hub's side of the Classroom, in memory. `refuse` answers the next save instead of saving it. */
async function stubTests(page: Page, tests: Shown[], matches: Match[] = []) {
  const state = { tests, matches, calls: [] as { path: string; body: Record<string, unknown> }[], refuse: null as ((route: Route) => Promise<void>) | null, saveTakesMs: 0 };
  const shown = () => ({ tests: state.tests, matches: state.matches, score: [{ agent: "sora", trained: 0, blank: 0, bothBad: 0 }] });
  await page.route("**/api/class-tests**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/class-tests", "");
    if (request.method() === "GET") return route.fulfill({ json: shown() });
    const body = request.postDataJSON() as Record<string, unknown>;
    state.calls.push({ path, body });
    if (path === "/add") {
      const { refuse } = state;
      state.refuse = null;
      if (refuse !== null) return refuse(route);
      if (state.saveTakesMs > 0) await new Promise((done) => setTimeout(done, state.saveTakesMs));
      state.tests = [{ id: `added-${state.calls.length}`, agent: String(body.member), ask: String(body.ask), question: "Which answer is better?", output: "text", added: true }, ...state.tests];
    } else if (path === "/remove") state.tests = state.tests.filter((each) => each.id !== body.test);
    else return route.fulfill({ status: 500, json: { reason: "Nothing here may start a run." } });
    return route.fulfill({ json: shown() });
  });
  return state;
}

/** By keyboard: on a 320px stage the Hall's name lies over the Classroom's, which isn't what these check. */
async function openClassroom(page: Page): Promise<void> {
  await page.locator(".classroom-tag").press("Enter");
}

async function openSora(page: Page): Promise<string[]> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  const problems = watchProblems(page);
  await page.goto(`${hub.origin}${PAGE}`);
  await openClassroom(page);
  await panel(page).locator('.class-person[data-agent="sora"]').click();
  await expect(addButton(page)).toBeVisible();
  return problems;
}

const panel = (page: Page) => page.locator("#focus");
const addButton = (page: Page) => panel(page).getByRole("button", { name: "Add a test" });
const box = (page: Page) => panel(page).getByLabel("What would you ask Sora?");
const save = (page: Page) => panel(page).getByRole("button", { name: "Save", exact: true });
const asks = (page: Page) => panel(page).locator(".class-test .class-ask");

async function snap(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS_FOLDER === undefined) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${process.env.SHOTS_FOLDER}/${name}.png` });
}

for (const width of [320, 393]) {
  test(`at ${width} wide: add a test, run nothing, then remove it`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 852 });
    const state = await stubTests(page, [BUILT_IN]);
    const problems = await openSora(page);
    await expect(panel(page).getByRole("button", { name: /^Remove/ })).toHaveCount(0);
    await addButton(page).scrollIntoViewIfNeeded();
    await snap(page, `${width}-1-list`);

    await addButton(page).click();
    await expect(box(page)).toBeFocused();
    await panel(page).getByRole("button", { name: "Cancel" }).click();
    await expect(box(page)).toHaveCount(0);
    await expect(addButton(page)).toBeFocused();
    expect(state.calls).toEqual([]);

    await addButton(page).click();
    await box(page).fill(TYPED);
    await expect(save(page)).toBeInViewport({ ratio: 1 });
    await snap(page, `${width}-2-box`);
    for (const each of [save(page), panel(page).getByRole("button", { name: "Cancel" })]) expect((await each.boundingBox())!.height).toBeGreaterThanOrEqual(TAP_PX);
    state.saveTakesMs = 300;
    // Two taps with no gap between them, faster than any redraw.
    await save(page).evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect(asks(page)).toHaveText([`“${TYPED}”`, "“make the kite stand nicer”"]);
    await expect(addButton(page)).toBeFocused();
    await expect(panel(page).getByRole("status").filter({ hasText: "Saved. It runs only when you tap Run." })).toBeVisible();
    await expect(panel(page)).toContainText("Each test is two Claude runs on your plan.");
    expect(state.calls).toEqual([{ path: "/add", body: { member: "sora", ask: TYPED } }]);
    await snap(page, `${width}-3-saved`);

    const removes = panel(page).getByRole("button", { name: /^Remove/ });
    await expect(removes).toHaveCount(1);
    const size = (await removes.boundingBox())!;
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(TAP_PX);
    expect(await panel(page).locator(".focus-body").evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
    await removes.click();
    await expect(asks(page)).toHaveText(["“make the kite stand nicer”"]);
    await expect(addButton(page)).toBeFocused();
    expect(state.calls.map((call) => call.path)).toEqual(["/add", "/remove"]);
    expect(problems).toEqual([]);
  });

  test(`at ${width} wide: a refused save says why by the box and keeps the words`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 852 });
    const state = await stubTests(page, [BUILT_IN]);
    await openSora(page);
    await addButton(page).click();
    await box(page).fill(TYPED);
    state.refuse = (route) => route.fulfill({ status: 400, json: { reason: "That's 640 letters. Keep it to 600." } });
    await save(page).click();
    const why = panel(page).getByRole("alert");
    await expect(why).toHaveText("That's 640 letters. Keep it to 600.");
    await expect(box(page)).toHaveValue(TYPED);
    await expect(box(page)).toBeFocused();
    await expect(save(page)).toBeInViewport({ ratio: 1 });
    await snap(page, `${width}-4-refused`);

    state.refuse = (route) => route.abort();
    await save(page).click();
    await expect(why).toHaveText("Couldn't reach the hub. Try again.");
    // Leaving the page and closing the whole panel don't lose the words either.
    await panel(page).getByRole("button", { name: "Everyone" }).click();
    await page.locator("#focus-close").click();
    await expect(panel(page)).toBeHidden();
    await openClassroom(page);
    await panel(page).locator('.class-person[data-agent="sora"]').click();
    await expect(box(page)).toHaveValue(TYPED);
    await save(page).click();
    await expect(asks(page).first()).toHaveText(`“${TYPED}”`);
  });
}

for (const height of [659, 852]) test(`with the phone's keyboard up on a ${height}px tall screen, the box and its buttons stay above it`, async ({ page }) => {
  await page.setViewportSize({ width: 393, height });
  await stubTests(page, [BUILT_IN]);
  await openSora(page);
  await addButton(page).click();
  // Chromium has no on-screen keyboard: this is what iOS reports while one covers 336px.
  await page.evaluate(() => {
    const view = window.visualViewport!;
    const height = view.height - 336;
    Object.defineProperty(view, "height", { configurable: true, get: () => height });
    view.dispatchEvent(new Event("resize"));
  });
  await expect(panel(page)).toHaveClass(/typing/);
  const keyboardTop = page.viewportSize()!.height - 336;
  await expect
    .poll(async () => {
      const [field, button, body] = [(await box(page).boundingBox())!, (await save(page).boundingBox())!, (await panel(page).locator(".focus-body").boundingBox())!];
      return field.y >= body.y && button.y + button.height <= body.y + body.height && body.y + body.height <= keyboardTop;
    })
    .toBe(true);
  await snap(page, `393-5-keyboard-${height}`);
});

test("news from the hub never redraws the box while Keani is typing", async ({ page }) => {
  const running: Match = { id: "m1", test: "added-9", agent: "sora", ask: "an older one", question: "Which answer is better?", output: "text", running: true, sides: { a: { done: false, text: null, image: null, object: null }, b: { done: false, text: null, image: null, object: null } } };
  const state = await stubTests(page, [{ id: "added-9", agent: "sora", ask: "an older one", question: "Which answer is better?", output: "text", added: true }, BUILT_IN], [running]);
  await openSora(page);
  // Its test is out: nothing else runs, and it can't be removed.
  await expect(asks(page)).toHaveCount(2);
  await expect(panel(page).getByRole("button", { name: /^(Run|Remove)/ })).toHaveCount(0);
  await addButton(page).click();
  await box(page).pressSequentially("half a th");
  await box(page).evaluate((field) => field.addEventListener("blur", () => (field.dataset.blurred = "yes")));
  state.matches = [{ ...running, running: false }];
  await page.waitForResponse((response) => response.url().endsWith("/api/class-tests"));
  await page.waitForResponse((response) => response.url().endsWith("/api/class-tests"));
  await box(page).pressSequentially("ought");
  await expect(box(page)).toHaveValue("half a thought");
  await expect(box(page)).not.toHaveAttribute("data-blurred", "yes");
  await save(page).click();
  await expect(panel(page).getByRole("button", { name: "Judge the last test first" })).toBeVisible();
  await expect(panel(page)).toContainText("Saved. You can run it once the last test is judged.");
  await expect(panel(page).getByRole("button", { name: /^Remove/ })).toHaveCount(2);
});
