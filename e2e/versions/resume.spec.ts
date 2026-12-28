import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { PAGE, TAP_PX, watchProblems } from "./stage-kit";

// Resumes, under Big Bro (step 182). Everybody here is invented, and every call is answered here, so no run can start.

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());
test.use({ ...iPhone15 });
test.beforeEach(() => test.setTimeout(90_000));

type Job = { what: string; paid: boolean | null; when: string; did: string; amount: string };
const nobody = (id: string, name: string, mine: boolean) => ({
  id, name, mine, start: null as null | "resume" | "questions", resume: "", job: "", hasFacts: false, running: null as null | string, failed: null as null | string,
  answers: { jobs: [] as Job[], school: "", goodAt: "", lookingFor: "" },
  contact: { fullName: "", phone: "", email: "", city: "", link: "" },
  answer: null as unknown, made: null as unknown,
});
type Person = ReturnType<typeof nobody>;

const REACH = {
  stale: false, fit: "reach", why: "The job asks for eight years of running a kitchen, and this shows one summer washing dishes.", missing: ["Eight years running a kitchen", "A food safety certificate"], closer: "Prep cook or kitchen helper",
  asks: [
    { ask: "Eight years running a kitchen", must: true, onlyYouKnow: false, proof: [] },
    { ask: "Works weekends", must: true, onlyYouKnow: false, proof: ["Worked every Saturday"] },
    { ask: "18 or older", must: true, onlyYouKnow: true, proof: [] },
  ],
};
const MADE = {
  stale: false,
  leftOut: [{ text: "Led a team of 12", why: "12 isn't in what Robin gave you" }],
  sections: [{ title: "Work", entries: [{ heading: "Dishwasher, Corner Diner", place: "", when: "Summer 2025", lines: [{ plain: "Washed dishes for 200 people a night", polished: "Handled dishwashing, 200 people a night", proof: ["washed dishes, like 200 people a night"] }] }] }],
  skills: [{ name: "Spanish", proof: ["I speak Spanish with my family"] }],
};
const PICTURE = process.env.RESUME_PICTURE;
const picture = PICTURE !== undefined && existsSync(PICTURE) ? readFileSync(PICTURE) : Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");

async function stubResumes(page: Page, people: Person[]) {
  const state = { people, calls: [] as { path: string; body: Record<string, unknown> }[] };
  await page.route("**/api/resumes**", async (route) => {
    const request = route.request();
    const [, id, what] = new URL(request.url()).pathname.replace("/api/resumes", "").split("/");
    const person = state.people.find((one) => one.id === id);
    if (request.method() === "GET") {
      if (id === undefined) return route.fulfill({ json: { people: state.people.map((one) => ({ id: one.id, name: one.name, mine: one.mine, running: one.running !== null, ready: one.made !== null, failed: one.failed !== null })) } });
      if (person === undefined) return route.fulfill({ status: 404, json: { reason: "Not here." } });
      if (what === "page.png") return route.fulfill({ contentType: "image/png", body: picture });
      if (what === "resume.pdf") return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4" });
      return route.fulfill({ json: person });
    }
    if (what === "file") {
      state.calls.push({ path: "file", body: {} });
      return route.fulfill({ json: { words: "Robin Vale\nWashed dishes" } });
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    state.calls.push({ path: what ?? (id === undefined ? "add" : "change"), body });
    if (id === undefined) {
      const added = nobody(`${state.people.length}`.padStart(16, "a"), body.mine === true ? "You" : String(body.name), body.mine === true);
      state.people.push(added);
      return route.fulfill({ status: 201, json: added });
    }
    if (person === undefined) return route.fulfill({ status: 404, json: { reason: "Not here." } });
    if (what === "delete") state.people = state.people.filter((one) => one !== person);
    else if (what === "answer" || what === "write") person.running = what;
    else {
      Object.assign(person, body);
      person.start = body.resume !== undefined ? "resume" : body.answers !== undefined ? "questions" : person.start;
      person.hasFacts = person.resume !== "" || person.answers.jobs.some((job) => job.what !== "") || person.answers.goodAt !== "";
    }
    return route.fulfill({ status: what === "answer" || what === "write" ? 202 : 200, json: person });
  });
  return state;
}

async function openResumes(page: Page): Promise<string[]> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  const problems = watchProblems(page);
  await page.goto(`${hub.origin}${PAGE}`);
  await page.getByRole("button", { name: /^Big Bro/ }).first().press("Enter");
  await panel(page).getByRole("tab", { name: "Resumes" }).click();
  return problems;
}

const panel = (page: Page) => page.locator("#focus");
const press = (page: Page, name: string | RegExp) => panel(page).getByRole("button", { name, exact: typeof name === "string" }).click();
const says = (page: Page, words: string | RegExp) => expect(panel(page)).toContainText(words);

async function snap(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS_FOLDER === undefined) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${process.env.SHOTS_FOLDER}/${name}.png` });
}

/** Nothing runs off the side, and everything to tap is big enough for a thumb. */
async function fits(page: Page): Promise<void> {
  const wrong = await page.locator(".resumes").evaluate((root, least) => {
    const edge = root.getBoundingClientRect();
    return [...root.querySelectorAll("button, input:not([type=file]), textarea, .resume-pick, summary, p, strong, span, h3, h4")].flatMap((one) => {
      const box = one.getBoundingClientRect();
      if (box.width === 0) return [];
      const says = `${one.className || one.tagName}: ${one.textContent?.slice(0, 30)}`;
      const tall = one.matches("button, input, textarea, summary, .resume-pick") && box.height < least;
      return [...(tall ? [`${says} is ${box.height} tall`] : []), ...(box.right > edge.right + 1 ? [`${says} runs off the side`] : [])];
    });
  }, TAP_PX);
  expect(wrong).toEqual([]);
}

const robin = (over: Partial<Person> = {}): Person => ({ ...nobody("b".repeat(16), "Robin", false), start: "resume", resume: "Robin Vale\nWashed dishes", hasFacts: true, contact: { fullName: "Robin Vale", phone: "", email: "robin@example.com", city: "", link: "" }, ...over });

test("only Big Bro has a Resumes tab", async ({ page }) => {
  await stubResumes(page, []);
  const problems = await openResumes(page);
  await expect(panel(page).getByRole("tab")).toHaveText(["Talk", "Jobs", "Resumes"]);
  await says(page, "It all stays on your Mac");
  await fits(page);
  await snap(page, "1-empty");
  expect(problems).toEqual([]);
});

test("starting from nothing: ask if it's okay first, then one question at a time, saved as it goes", async ({ page }) => {
  const state = await stubResumes(page, []);
  const problems = await openResumes(page);
  await press(page, "Someone new");
  await says(page, "Is it okay if I save your details");
  await snap(page, "2-okay");
  expect(state.calls).toEqual([]);
  await press(page, "They said yes");
  await panel(page).getByLabel("What's their first name?").fill("Robin");
  await press(page, "Next");
  await says(page, "Does Robin have a resume?");
  expect(state.calls[0]).toEqual({ path: "add", body: { name: "Robin", okToSave: true } });
  await press(page, "No, start from nothing");

  const answer = async (question: RegExp, words: string) => {
    await panel(page).getByRole("textbox", { name: question }).fill(words);
    await press(page, "Next");
  };
  await says(page, "1 of 13");
  await fits(page);
  await snap(page, "3-question");
  await press(page, "Next");
  await says(page, "tap Don't know");
  await answer(/What work have you done/, "Dishwasher at a diner");
  await says(page, "Were you paid");
  await press(page, "Yes");
  await answer(/When was that/, "summer 2025");
  await answer(/What did you do there/, "washed dishes");
  await says(page, "How much, or how many");
  // Closed halfway: what was said is still there.
  await panel(page).getByRole("tab", { name: "Jobs" }).click();
  await panel(page).getByRole("tab", { name: "Resumes" }).click();
  await says(page, "How much, or how many");
  await press(page, "Don't know");
  await says(page, "Any other work?");
  await press(page, "Yes");
  await says(page, "What was the next one?");
  await press(page, "Don't know");
  await says(page, "Where did you go to school");
  for (let left = 0; left < 7; left += 1) await press(page, "Don't know");
  await says(page, "Write the resume");
  expect(state.people[0].answers.jobs).toEqual([{ what: "Dishwasher at a diner", paid: true, when: "summer 2025", did: "washed dishes", amount: "" }]);
  expect(state.calls.some((call) => call.path === "write" || call.path === "answer")).toBe(false);
  expect(problems).toEqual([]);
});

test("a file is read, checked by Keani, and saved only then", async ({ page }) => {
  const state = await stubResumes(page, []);
  await openResumes(page);
  await press(page, "Add mine");
  await says(page, "Do you have a resume?");
  await press(page, "Yes, add it");
  await panel(page).locator("input[type=file]").setInputFiles({ name: "r.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await says(page, "Check that it read right");
  await expect(panel(page).getByLabel("Your resume")).toHaveValue("Robin Vale\nWashed dishes");
  expect(state.calls.map((call) => call.path)).toEqual(["add", "file"]);
  await fits(page);
  await snap(page, "4-add");
  await press(page, "Save");
  await says(page, "What it's made from");
  expect(state.calls.at(-1)).toEqual({ path: "change", body: { resume: "Robin Vale\nWashed dishes" } });
});

test("a reach says so, says why, and writes nothing until Keani says yes", async ({ page }) => {
  const state = await stubResumes(page, [robin({ job: "Head chef wanted" })]);
  await openResumes(page);
  await press(page, /Robin/);
  await says(page, "One Claude run on your plan");
  await press(page, "Get the straight answer");
  await says(page, "He's reading the job post");
  const scrolled = () => panel(page).locator(".tab-page").evaluate((tab) => tab.scrollTop);
  await panel(page).locator(".tab-page").evaluate((tab) => (tab.scrollTop = 60));
  const before = await scrolled();
  expect(before).toBeGreaterThan(0);
  await page.waitForResponse((answer) => answer.url().includes(`/api/resumes/${"b".repeat(16)}`));
  await page.waitForTimeout(500);
  expect(await scrolled()).toBe(before);
  Object.assign(state.people[0], { running: null, answer: REACH });
  await says(page, "It's a reach");
  await says(page, "Still want to do it?");
  await says(page, "Prep cook or kitchen helper");
  await says(page, "Nothing here");
  await says(page, "Check this one yourself");
  await fits(page);
  await snap(page, "5-reach");
  expect(state.calls.map((call) => call.path)).toEqual(["answer"]);
  await press(page, "Yes, write it");
  await says(page, "He's writing it");
  expect(state.calls.at(-1)).toEqual({ path: "write", body: { anyway: true } });
});

test("the finished resume: two ways to say it, each line beside the real one, what was left out, and Send it", async ({ page }) => {
  await page.addInitScript(() => {
    const kept = window as unknown as { sent: string[] };
    kept.sent = [];
    Object.assign(navigator, { canShare: () => true, share: async (what: { files: File[] }) => void kept.sent.push(what.files[0].name, what.files[0].type) });
  });
  await stubResumes(page, [robin({ made: MADE })]);
  const problems = await openResumes(page);
  await press(page, /Robin/);
  await says(page, "Washed dishes for 200 people a night");
  await says(page, "washed dishes, like 200 people a night");
  await fits(page);
  await snap(page, "6-made");
  await press(page, "Polished");
  await says(page, "Handled dishwashing, 200 people a night");
  await expect(panel(page).locator(".resume-picture")).toHaveAttribute("src", /say=polished/);
  await panel(page).getByText("1 thing was left out").click();
  await says(page, "12 isn't in what Robin gave you");
  await press(page, "Send it");
  expect(await page.evaluate(() => (window as unknown as { sent: string[] }).sent)).toEqual(["Robin Vale resume.pdf", "application/pdf"]);
  await panel(page).getByText("Each line, and where it came from").scrollIntoViewIfNeeded();
  await snap(page, "7-lines");
  expect(problems).toEqual([]);
});

test("deleting somebody asks once, then everything about them is gone", async ({ page }) => {
  const state = await stubResumes(page, [robin()]);
  await openResumes(page);
  await press(page, /Robin/);
  await press(page, "Delete everything about Robin");
  await says(page, "can't be undone");
  expect(state.calls).toEqual([]);
  await press(page, "Delete it");
  await says(page, "Someone new");
  await expect(panel(page)).not.toContainText("Robin");
});

test("fits the smallest phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await stubResumes(page, [robin({ job: "Head chef wanted", answer: REACH })]);
  await openResumes(page);
  await fits(page);
  await press(page, /Robin/);
  await says(page, "Still want to do it?");
  await fits(page);
  await snap(page, "8-small");
});
