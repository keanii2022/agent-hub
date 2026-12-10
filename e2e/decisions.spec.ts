import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import {
  DESK_DECISIONS_ROUTE,
  NOTE_MAX_LENGTH,
  type DecisionOutcome,
  type DeskAnswer,
  type DeskDecisions,
} from "../lib/decisions";
import { deskItemsFrom, type DeskItem } from "../lib/desk";
import { asksFrom } from "../lib/village/asks";
import { noDoorWordsFor } from "../lib/village/asks/words";
import { VILLAGE_STATE_ROUTE, type VillageState } from "../lib/village/state";
import { DECISIONS_HUB_MOMENT } from "./decisions-hub";
import { expectPlainWordsOnScreen } from "./plain-words";

// These tests write to the hub's record, which stays. They run against a hub
// of their own (see decisions-hub.ts), one after another, in any order. No
// house in the invented test village can take answers, so a door taking or
// refusing one is checked in tests/decisions/decide.test.ts with an invented door.

/** The requests open at the hub's frozen moment in the invented test village, by a few words only they say. */
const PRICE = "Raise the price of the big box?";
const WELCOME_LETTER = "The welcome letter is ready to read";

// The development server adds its own floating badge, which is not part of the page.
async function hideTheDevBadge(page: Page): Promise<void> {
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
}

async function openPlaza(page: Page): Promise<Locator> {
  await page.goto("/?time=4200&scale=2");
  await hideTheDevBadge(page);
  const canvas = page.getByRole("img", { name: /plaza at dusk/i });
  await expect(canvas).toHaveAttribute("data-village-as-of", DECISIONS_HUB_MOMENT);
  return canvas;
}

/** The button over the agent that brings `item`: the asks' own key for it. */
async function askerOf(page: Page, item: DeskItem): Promise<Locator> {
  const ask = asksFrom(await villageNow(page.request)).find((made) => made.key === item.key);
  expect(ask, `${item.key} should be brought by an agent in the village`).toBeDefined();
  return page.locator(`button[data-asker="${item.project}/${ask!.from}"]`);
}

function dialog(page: Page): Locator {
  return page.getByRole("dialog").first();
}

async function villageNow(request: APIRequestContext): Promise<VillageState> {
  const response = await request.get(VILLAGE_STATE_ROUTE);
  expect(response.status()).toBe(200);
  return response.json();
}

async function decisionsNow(request: APIRequestContext): Promise<DeskDecisions> {
  const response = await request.get(DESK_DECISIONS_ROUTE);
  expect(response.status()).toBe(200);
  return response.json();
}

async function waitingItem(request: APIRequestContext, words: string): Promise<DeskItem> {
  const items = deskItemsFrom(await villageNow(request)).filter((item) => item.line.what.includes(words));
  expect(items.length, `"${words}" should be waiting on the decisions hub's desk`).toBeGreaterThan(0);
  return items.sort((first, second) => first.waitedMs - second.waitedMs)[0];
}

async function answerOnRecordFor(request: APIRequestContext, item: DeskItem): Promise<DeskAnswer | undefined> {
  const { answers } = await decisionsNow(request);
  return answers.find((made) => made.project === item.project && made.lineId === item.lineId);
}

async function sendDecision(request: APIRequestContext, data: unknown, headers: Record<string, string> = {}) {
  const response = await request.post(DESK_DECISIONS_ROUTE, {
    data,
    headers: { "content-type": "application/json", ...headers },
  });
  return { status: response.status(), body: (await response.json()) as DecisionOutcome };
}

const RULE_CODE = /\b[HQ]\d{1,2}\b/;
const CODE_WORDS = [
  "refused_by_project",
  "already_decided",
  "note_needed",
  "not_recorded",
  "no_answer",
  "no_door",
  "needs_human",
  "result_ready",
  "undefined",
  "null",
  "NaN",
];

/** H12: nothing a person reads in the village is a rule code, an outcome's code name or a line's id. */
async function expectPlainWordsOnly(page: Page, lineIds: readonly string[]): Promise<void> {
  await expectPlainWordsOnScreen(page, { lineIds });
  const words = await page.locator("body").innerText();
  expect(words).not.toMatch(RULE_CODE);
  for (const code of CODE_WORDS) expect(words).not.toContain(code);
  for (const named of await page.locator("[aria-label]").all()) {
    expect(await named.getAttribute("aria-label")).not.toMatch(RULE_CODE);
  }
}

test("H1: nothing is decided until the owner presses a stamp: looking, opening the note and leaving it decide nothing", async ({
  page,
}) => {
  const price = await waitingItem(page.request, PRICE);
  const decisionsBefore = await decisionsNow(page.request);
  const villageBefore = await villageNow(page.request);

  // No house in the test village can take answers, so the page alone is told this one can, to show its stamps.
  await page.route(`**${DESK_DECISIONS_ROUTE}`, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const real = (await (await route.fetch()).json()) as DeskDecisions;
    return route.fulfill({ json: { ...real, canAnswer: [price.project] } });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPlaza(page);
  const asker = await askerOf(page, price);
  await asker.focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  // Every stamp is one of the request's own choices, and none of them is pressed for the owner.
  await expect(dialog(page).locator(".ask-stamp")).toHaveCount(price.line.choices!.length);
  await dialog(page).locator("[data-stamp=go]").hover();

  // Opening the note and backing out, with Escape and with BACK.
  await dialog(page).locator("[data-stamp=no]").click();
  await dialog(page).getByRole("textbox").fill("Not sure yet");
  await page.keyboard.press("Escape");
  await expect(dialog(page).getByRole("textbox")).toHaveCount(0);
  await dialog(page).locator("[data-stamp=no]").click();
  await dialog(page).getByRole("button", { name: "BACK" }).click();
  await expect(dialog(page).getByRole("textbox")).toHaveCount(0);
  // Reading the whole letter, then leaving.
  await dialog(page).locator(".ask-preview").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(asker).toBeFocused();

  // The route takes no other kind of request.
  for (const send of [page.request.put, page.request.patch, page.request.delete]) {
    expect((await send.call(page.request, DESK_DECISIONS_ROUTE, { data: {} })).status()).toBe(405);
  }

  expect(await decisionsNow(page.request)).toEqual(decisionsBefore);
  expect(await answerOnRecordFor(page.request, price)).toBeUndefined();
  expect(await villageNow(page.request)).toEqual(villageBefore);
});

test("the hub takes only what a desk button can send, and checks it against its own record", async ({ page }) => {
  const price = await waitingItem(page.request, PRICE);
  const letter = await waitingItem(page.request, WELCOME_LETTER);
  const decisionsBefore = await decisionsNow(page.request);
  const villageBefore = await villageNow(page.request);
  const aboutPrice = { project: price.project, lineId: price.lineId };

  const refused: [unknown, number, DecisionOutcome["outcome"]][] = [
    // Not what a button sends.
    [[], 400, "not_understood"],
    ["approve", 400, "not_understood"],
    [{}, 400, "not_understood"],
    [{ ...aboutPrice }, 400, "not_understood"],
    [{ ...aboutPrice, choice: 1 }, 400, "not_understood"],
    [{ ...aboutPrice, choice: "approve", amount: 5 }, 400, "not_understood"],
    [{ ...aboutPrice, choice: "approve", line: { ...price.line, choices: [] } }, 400, "not_understood"],
    [{ ...aboutPrice, choice: "reject", note: "x".repeat(NOTE_MAX_LENGTH + 1) }, 400, "not_understood"],
    // Not on the hub's record as waiting, whatever the page thinks.
    [{ project: "no-such-project", lineId: price.lineId, choice: "approve" }, 404, "not_waiting"],
    [{ project: price.project, lineId: "no-such-line", choice: "approve" }, 404, "not_waiting"],
    [{ project: letter.project, lineId: letter.lineId, choice: "approve" }, 404, "not_waiting"],
    // H3: waiting, but its project can't take answers from the hub, so nothing is written or sent.
    [{ ...aboutPrice, choice: "approve" }, 409, "no_door"],
  ];
  for (const [data, status, outcome] of refused) {
    const answer = await sendDecision(page.request, data);
    expect(answer, JSON.stringify(data)).toMatchObject({ status, body: { outcome } });
    expect(answer.body.words).not.toMatch(RULE_CODE);
  }

  // Another website can't make the owner's browser decide.
  const fromElsewhere = await sendDecision(
    page.request,
    { ...aboutPrice, choice: "approve" },
    { origin: "https://elsewhere.example" },
  );
  expect(fromElsewhere).toMatchObject({ status: 403, body: { outcome: "not_understood" } });
  const asAForm = await page.request.post(DESK_DECISIONS_ROUTE, {
    form: { ...aboutPrice, choice: "approve" },
  });
  expect(asAForm.status()).toBe(415);

  // None of it left a mark.
  expect(await decisionsNow(page.request)).toEqual(decisionsBefore);
  expect(await villageNow(page.request)).toEqual(villageBefore);
});

// ---- A house without a door ----

test("H3: a house that can't take answers gets no stamps, and its agent says so in plain words", async ({ page }) => {
  const price = await waitingItem(page.request, PRICE);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPlaza(page);
  await (await askerOf(page, price)).click();

  await expect(dialog(page)).toContainText(noDoorWordsFor(price.project));
  await expect(dialog(page).locator(".ask-stamp")).toHaveCount(0);
  await expect(dialog(page).getByRole("textbox")).toHaveCount(0);
  await expectPlainWordsOnly(page, [price.lineId]);
});
