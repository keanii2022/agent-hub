import { expect, test, type Locator, type Page } from "@playwright/test";
import { houses } from "../config/houses";
import type { FeedLine } from "../lib/feed/format";
import { TEAM_HOUSE_PROJECT } from "../lib/demo/scripts/team-house";
import { HOUSE_PROJECTS, translateCrewFile } from "../lib/feed/translators/build-board-crew";
import { palette } from "../lib/village/engine";
import { panesOf } from "../lib/village/crew";
import { villageHouses } from "../lib/village/houses";
import { plazaLayout, type Rect } from "../lib/village/plaza";
import { VILLAGE_STATE_ROUTE, projectsOf, villageStateAt, type VillageState } from "../lib/village/state";
import { pagerScreenOf } from "../lib/village/street";
import { FROZEN_HUB_MOMENT, expectTheFrozenVillage } from "./frozen-hub";

// The crew walk to work and home again. The hub's answers here are the frozen
// hub's own, with the residents of a scripted crew file added the way the hub
// adds them: through the crew translator and the village's state. Every run,
// id and time in the file is invented.

const APPROVAL_DESK = "approval-desk";
const TEAM_HOUSE = villageHouses.find((house) => house.project === TEAM_HOUSE_PROJECT)!.name;
const APPROVAL_DESK_HOUSE = villageHouses.find((house) => house.project === APPROVAL_DESK)!.name;
const RULE_CODE = /\b[HQ]\d{1,2}\b/;

const frozenSeconds = Date.parse(FROZEN_HUB_MOMENT) / 1000;
const hexxAtWork = { id: "run-1", who: "hexx", project: TEAM_HOUSE_PROJECT, status: "working", started: frozenSeconds - 60 };
const hexxDone = { ...hexxAtWork, status: "done", ended: frozenSeconds - 10 };
const jigStuck = { id: "run-2", who: "jig", project: APPROVAL_DESK, status: "stuck", started: frozenSeconds - 90 };
const melloElsewhere = { id: "run-3", who: "mello", project: "a-project-with-no-house", status: "working", started: frozenSeconds - 30 };

function crewFile(open: object[], history: Record<string, object[]> = {}) {
  return {
    updated: frozenSeconds - 5,
    open: Object.fromEntries(open.map((run) => [(run as { id: string }).id, run])),
    agents: Object.fromEntries(Object.entries(history).map(([who, runs]) => [who, { history: runs }])),
  };
}

/** The frozen hub's answer with the crew file's residents moved into their houses. */
function withCrew(frozen: VillageState, file: object): VillageState {
  const crewOnly = villageStateAt({
    projects: projectsOf(houses),
    lines: translateCrewFile(file).lines,
    now: new Date(FROZEN_HUB_MOMENT),
  });
  return {
    ...frozen,
    projects: frozen.projects.map((project) => {
      const residents = crewOnly.projects.find((found) => found.project === project.project)?.agents ?? [];
      const agents = [...project.agents, ...residents];
      return { ...project, agents, workingCount: agents.filter((agent) => agent.isWorking).length };
    }),
  };
}

async function frozenVillage(page: Page): Promise<VillageState> {
  const response = await page.request.get(VILLAGE_STATE_ROUTE);
  expect(response.status()).toBe(200);
  return response.json();
}

async function coloursIn(canvas: Locator, area: Rect): Promise<Set<string>> {
  const numbers = await canvas.evaluate((element: HTMLCanvasElement, { x, y, width, height }) => {
    const scale = Number(element.dataset.pixelScale);
    const context = element.getContext("2d");
    if (!context) throw new Error("Could not read the canvas");
    return Array.from(context.getImageData(x * scale, y * scale, width * scale, height * scale).data);
  }, area);
  const colours = new Set<string>();
  for (let offset = 0; offset < numbers.length; offset += 4) {
    const [red, green, blue] = numbers.slice(offset, offset + 3);
    colours.add("#" + [red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join(""));
  }
  return colours;
}

const cottageOf = (name: string) => plazaLayout.cottages.find((cottage) => cottage.name === name)!;

async function lampsAreOn(canvas: Locator, name: string): Promise<boolean> {
  return (await coloursIn(canvas, panesOf(cottageOf(name))[0])).has(palette.lamp);
}

// The page's own time, moved on by hand, as in the urgent walk's test: the
// same number of steps always paints the same frame.
const CLOCK_STEP_MS = 96;
const LONGEST_WAIT_MS = 120_000;

async function runTheClockUntil(page: Page, what: string, isThere: () => Promise<boolean>): Promise<void> {
  for (let ranMs = 0; ranMs <= LONGEST_WAIT_MS; ranMs += CLOCK_STEP_MS) {
    if (await isThere()) return;
    await page.clock.runFor(CLOCK_STEP_MS);
  }
  throw new Error(`The village never got to: ${what}`);
}

async function runTheClockFor(page: Page, steps: number): Promise<void> {
  for (let step = 0; step < steps; step += 1) await page.clock.runFor(CLOCK_STEP_MS);
}

test("the frozen plaza shows the crew's ten cottages with their names, everyone home", async ({ page }) => {
  await page.goto("/?time=4200&scale=2");
  const canvas = page.getByRole("img", { name: /plaza at dusk/i });
  await expect(canvas).toHaveAttribute("data-pixel-scale", "2");
  await expectTheFrozenVillage(canvas);
  await expect(canvas).toHaveAttribute("data-crew-out", "");
  for (const cottage of plazaLayout.cottages) expect(await lampsAreOn(canvas, cottage.name)).toBe(true);
});

test("a scripted crew file walks Hexx from his cottage to work and home again, a stuck one waits outside, and a job with no house leaves Mello home", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));

  const frozen = await frozenVillage(page);
  const atWork = withCrew(frozen, crewFile([hexxAtWork, jigStuck, melloElsewhere]));
  const finished = withCrew(frozen, crewFile([jigStuck, melloElsewhere], { hexx: [hexxDone] }));

  // Held answers reach the page at a moment of the test's choosing, so the walk starts on the same frame every time.
  let hubAnswers = frozen;
  let answersAreHeld: Promise<void> | null = null;
  let letAnswersGo = (): void => {};
  let aQuestionIsWaiting = false;
  await page.route(`**${VILLAGE_STATE_ROUTE}`, async (route) => {
    if (answersAreHeld) {
      aQuestionIsWaiting = true;
      await answersAreHeld;
      aQuestionIsWaiting = false;
    }
    await route.fulfill({ json: hubAnswers });
  });
  const answerNext = async (answer: VillageState): Promise<void> => {
    answersAreHeld = new Promise((resolve) => {
      letAnswersGo = resolve;
    });
    await runTheClockUntil(page, "the page asking the hub again", async () => aQuestionIsWaiting);
    hubAnswers = answer;
    answersAreHeld = null;
    letAnswersGo();
  };

  await page.clock.install({ time: new Date(FROZEN_HUB_MOMENT) });
  await page.clock.pauseAt(new Date(FROZEN_HUB_MOMENT));
  await page.goto("/?scale=2");
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  const canvas = page.locator("canvas");
  await expect(canvas).toHaveAttribute("data-pixel-scale", "2");

  const crewOutIs = (words: string) => async (): Promise<boolean> => ((await canvas.getAttribute("data-crew-out")) ?? "") === words;
  await runTheClockUntil(page, "the hub's first answer", async () => (await canvas.getAttribute("data-village-as-of")) === FROZEN_HUB_MOMENT);
  await expect(canvas).toHaveAttribute("data-crew-out", "");
  expect(await lampsAreOn(canvas, "hexx")).toBe(true);

  // Everything the page says about the crew out of their cottages, in order.
  await canvas.evaluate((element) => {
    const told: string[] = [];
    (window as unknown as { crewStory: string[] }).crewStory = told;
    const note = (): void => {
      const words = (element as HTMLElement).dataset.crewOut ?? "";
      if (told[told.length - 1] !== words) told.push(words);
    };
    new MutationObserver(note).observe(element, { attributes: true, attributeFilter: ["data-crew-out"] });
    note();
  });
  const story = (): Promise<string[]> => page.evaluate(() => (window as unknown as { crewStory: string[] }).crewStory);

  await answerNext(atWork);
  const bothWalking = `Hexx is walking to ${TEAM_HOUSE}. Jig is walking to ${APPROVAL_DESK_HOUSE}.`;
  await runTheClockUntil(page, "the crew setting off", crewOutIs(bothWalking));
  await runTheClockFor(page, 20);
  // Clear of his door by now: his lamps are off, and Mello's, whose job has no house, are still on.
  expect(await lampsAreOn(canvas, "hexx")).toBe(false);
  expect(await lampsAreOn(canvas, "mello")).toBe(true);
  await expect(canvas).toHaveScreenshot("crew-walking-to-work-2x.png", { maxDiffPixels: 0, threshold: 0 });

  const hexxAtWorkJigOutside = `Hexx is at work in ${TEAM_HOUSE}. Jig is waiting outside ${APPROVAL_DESK_HOUSE}.`;
  await runTheClockUntil(page, "Hexx at work and Jig outside", crewOutIs(hexxAtWorkJigOutside));
  await runTheClockFor(page, 2);
  await expect(canvas).toHaveScreenshot("crew-at-work-and-stuck-2x.png", { maxDiffPixels: 0, threshold: 0 });

  await answerNext(finished);
  await runTheClockUntil(page, "Hexx setting off home", crewOutIs(`Hexx is walking home. Jig is waiting outside ${APPROVAL_DESK_HOUSE}.`));
  await runTheClockFor(page, 40);
  await expect(canvas).toHaveScreenshot("crew-walking-home-2x.png", { maxDiffPixels: 0, threshold: 0 });

  await runTheClockUntil(page, "Hexx home again", crewOutIs(`Jig is waiting outside ${APPROVAL_DESK_HOUSE}.`));
  expect(await lampsAreOn(canvas, "hexx")).toBe(true);
  const told = await story();
  expect(told[0]).toBe("");
  expect(told).toContain(bothWalking);
  expect(told).toContain(hexxAtWorkJigOutside);
  expect(told.at(-1)).toBe(`Jig is waiting outside ${APPROVAL_DESK_HOUSE}.`);
  for (const words of told) {
    expect(words).not.toMatch(/Mello/);
    expect(words).not.toMatch(RULE_CODE);
  }
  expect(pageErrors).toEqual([]);
});

const INBOX = "an-inbox-with-no-house";
const bigBroSorting = { id: "run-4", who: "big-bro", project: INBOX, status: "working", started: frozenSeconds - 40 };
const marsPosting = { id: "run-5", who: "mars", project: INBOX, status: "working", started: frozenSeconds - 40 };

/** The frozen hub's answer with work in projects without a house, and something the pager's back room found. */
function withLifeWork(frozen: VillageState, file: object): VillageState {
  const runsWithoutHouse = translateCrewFile(file, [...HOUSE_PROJECTS, INBOX]).lines;
  const found: FeedLine = {
    when: new Date(FROZEN_HUB_MOMENT).toISOString(),
    demo: false,
    project: "big-bro-pager",
    agent: "pager",
    step: "found_mail",
    status: "result_ready",
    id: "pager-1",
    request: "pager-1",
    what: "An email worth a look",
  };
  const lifeWork = villageStateAt({ projects: projectsOf(houses), lines: [...runsWithoutHouse, found], now: new Date(FROZEN_HUB_MOMENT) });
  return { ...frozen, withoutHouse: lifeWork.withoutHouse };
}

test("life work walks Big Bro into the post office and Mars to the notice board, and the pager lights up", async ({ page }) => {
  test.setTimeout(240_000);
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));

  const frozen = await frozenVillage(page);
  let hubAnswers = frozen;
  await page.route(`**${VILLAGE_STATE_ROUTE}`, (route) => route.fulfill({ json: hubAnswers }));

  await page.clock.install({ time: new Date(FROZEN_HUB_MOMENT) });
  await page.clock.pauseAt(new Date(FROZEN_HUB_MOMENT));
  await page.goto("/?scale=2");
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  const canvas = page.locator("canvas");
  await expect(canvas).toHaveAttribute("data-pixel-scale", "2");
  const crewOutIs = (words: string) => async (): Promise<boolean> => ((await canvas.getAttribute("data-crew-out")) ?? "") === words;
  await runTheClockUntil(page, "the hub's first answer", async () => (await canvas.getAttribute("data-village-as-of")) === FROZEN_HUB_MOMENT);
  const postOffice = plazaLayout.mainStreet.find((place) => place.place === "post office")!;
  expect((await coloursIn(canvas, pagerScreenOf(postOffice))).has(palette.lime)).toBe(false);

  hubAnswers = withLifeWork(frozen, crewFile([bigBroSorting, marsPosting]));
  await runTheClockUntil(page, "the crew setting off", crewOutIs("Mars is walking to the notice board. Big Bro is walking to the post office."));
  expect((await coloursIn(canvas, pagerScreenOf(postOffice))).has(palette.lime)).toBe(true);
  await runTheClockFor(page, 40);
  await expect(canvas).toHaveScreenshot("crew-walking-to-main-street-2x.png", { maxDiffPixels: 0, threshold: 0 });

  const there = "Mars is at work at the notice board. Big Bro is at work in the post office.";
  await runTheClockUntil(page, "both at work on Main Street", crewOutIs(there));
  expect(await lampsAreOn(canvas, "big-bro")).toBe(false);
  expect(await lampsAreOn(canvas, "hexx")).toBe(true);
  await expect(canvas).toHaveScreenshot("crew-at-work-on-main-street-2x.png", { maxDiffPixels: 0, threshold: 0 });
  expect(there).not.toMatch(RULE_CODE);
  expect(pageErrors).toEqual([]);
});
