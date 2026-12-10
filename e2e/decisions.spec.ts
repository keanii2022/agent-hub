import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import {
  DESK_DECISIONS_ROUTE,
  DESK_SEEN_ROUTE,
  NOTE_MAX_LENGTH,
  NO_DOOR_NOTE,
  SEEN_WORDS,
  type DecisionOutcome,
  type DeskAnswer,
  type DeskDecisions,
  type SeenOutcome,
} from "../lib/decisions";
import { DESK_LOG_ROUTE, deskItemsFrom, type DeskItem, type DeskLog } from "../lib/desk";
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

async function openDesk(page: Page): Promise<void> {
  await page.goto("/desk");
  await hideTheDevBadge(page);
  const desk = page.getByRole("main");
  await expect(
    desk,
    "The desk is not showing the decisions hub's frozen moment. Stop any hub already running on its port.",
  ).toHaveAttribute("data-desk-as-of", DECISIONS_HUB_MOMENT);
  await expect(desk).toHaveAttribute("data-log-as-of", DECISIONS_HUB_MOMENT);
}

async function openPlaza(page: Page): Promise<Locator> {
  await page.goto("/?time=4200&scale=2");
  await hideTheDevBadge(page);
  const canvas = page.getByRole("img", { name: /plaza at dusk/i });
  await expect(canvas).toHaveAttribute("data-village-as-of", DECISIONS_HUB_MOMENT);
  return canvas;
}

function waitingList(page: Page): Locator {
  return page.getByRole("region", { name: /^Waiting for you/ });
}

function cardOf(page: Page, item: DeskItem): Locator {
  return waitingList(page).locator(`article[data-project="${item.project}"][data-line-id="${item.lineId}"]`);
}

/** The one place the desk says what a button led to. */
function whatTheDeskSaid(page: Page): Locator {
  return page.locator("[data-desk-said]");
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

async function logNow(request: APIRequestContext): Promise<DeskLog> {
  const response = await request.get(DESK_LOG_ROUTE);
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

/** H12: nothing a person reads on the desk is a rule code, an outcome's code name or a line's id. */
async function expectPlainWordsOnly(page: Page, lineIds: readonly string[]): Promise<void> {
  await expectPlainWordsOnScreen(page, { lineIds });
  const words = await page.locator("body").innerText();
  expect(words).not.toMatch(RULE_CODE);
  for (const code of CODE_WORDS) expect(words).not.toContain(code);
  for (const named of await page.locator("[aria-label]").all()) {
    expect(await named.getAttribute("aria-label")).not.toMatch(RULE_CODE);
  }
}

test("H1: nothing is decided until the owner presses a choice: looking, opening the note and leaving it decide nothing", async ({
  page,
}) => {
  const price = await waitingItem(page.request, PRICE);
  const decisionsBefore = await decisionsNow(page.request);
  const linesBefore = (await logNow(page.request)).events.length;

  // No house in the test village can take answers, so the page alone is told this one can, to show its buttons.
  await page.route(`**${DESK_DECISIONS_ROUTE}`, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const real = (await (await route.fetch()).json()) as DeskDecisions;
    return route.fulfill({ json: { ...real, canAnswer: [price.project] } });
  });
  await openDesk(page);
  const card = cardOf(page, price);
  // Every choice is the request's own, and none of them is pressed for the owner.
  await expect(card.getByRole("button")).toHaveText(price.line.choices!.map((choice) => choice.label));
  await card.getByRole("button", { name: "Approve", exact: true }).focus();
  await card.getByRole("button", { name: "Approve", exact: true }).hover();

  // Opening the note and backing out, with Escape and with Cancel.
  await card.getByRole("button", { name: "Reject", exact: true }).click();
  await card.getByRole("textbox").fill("Not sure yet");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/desk$/);
  await expect(card.getByRole("textbox")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Reject", exact: true })).toBeFocused();
  await card.getByRole("button", { name: "Reject", exact: true }).click();
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(card.getByRole("textbox")).toHaveCount(0);

  // Reading the routes decides nothing either, and they take no other kind of request.
  await page.unroute(`**${DESK_DECISIONS_ROUTE}`);
  await page.reload();
  await openPlaza(page);
  for (const send of [page.request.put, page.request.patch, page.request.delete]) {
    expect((await send.call(page.request, DESK_DECISIONS_ROUTE, { data: {} })).status()).toBe(405);
    expect((await send.call(page.request, DESK_SEEN_ROUTE, { data: {} })).status()).toBe(405);
  }
  expect((await page.request.get(DESK_SEEN_ROUTE)).status()).toBe(405);

  expect(await decisionsNow(page.request)).toEqual(decisionsBefore);
  expect(await answerOnRecordFor(page.request, price)).toBeUndefined();
  expect((await logNow(page.request)).events).toHaveLength(linesBefore);
});

test("the hub takes only what a desk button can send, and checks it against its own record", async ({ page }) => {
  const price = await waitingItem(page.request, PRICE);
  const letter = await waitingItem(page.request, WELCOME_LETTER);
  const decisionsBefore = await decisionsNow(page.request);
  const villageBefore = await villageNow(page.request);
  const linesBefore = (await logNow(page.request)).events.length;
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

  const seenRefused: [unknown, number, SeenOutcome["outcome"]][] = [
    [{}, 400, "not_understood"],
    [{ project: letter.project, lineId: letter.lineId, seen: true }, 400, "not_understood"],
    [{ project: "no-such-project", lineId: letter.lineId }, 404, "not_a_result"],
    // A request waiting for an answer is not a result: it can't be waved away as seen.
    [{ ...aboutPrice }, 404, "not_a_result"],
  ];
  for (const [data, status, outcome] of seenRefused) {
    const response = await page.request.post(DESK_SEEN_ROUTE, { data });
    expect(response.status(), JSON.stringify(data)).toBe(status);
    expect(await response.json()).toMatchObject({ outcome });
  }

  // None of it left a mark.
  expect(await decisionsNow(page.request)).toEqual(decisionsBefore);
  expect(await villageNow(page.request)).toEqual(villageBefore);
  expect((await logNow(page.request)).events).toHaveLength(linesBefore);
});

// ---- Seen ----

test("a ready result marked as seen leaves the desk and the stack, and stays in the log", async ({ page }) => {
  const before = await villageNow(page.request);
  const letter = await waitingItem(page.request, WELCOME_LETTER);
  const decisionsBefore = await decisionsNow(page.request);
  const linesBefore = (await logNow(page.request)).events.length;

  const canvas = await openPlaza(page);
  await expect(canvas).toHaveAttribute("data-desk-papers", String(before.waitingCount));

  await openDesk(page);
  const card = cardOf(page, letter);
  // A result has nothing to choose: one button, and no note.
  await expect(card.getByRole("button")).toHaveText(["Mark as seen"]);
  await card.getByRole("button", { name: "Mark as seen" }).focus();
  await page.keyboard.press("Enter");

  await expect(whatTheDeskSaid(page)).toHaveText(SEEN_WORDS);
  await expect(whatTheDeskSaid(page)).toBeFocused();
  await expect(card).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 2, name: `Waiting for you (${before.waitingCount - 1})` }),
  ).toBeVisible();

  const after = await villageNow(page.request);
  expect(after.waitingCount).toBe(before.waitingCount - 1);
  expect(deskItemsFrom(after).map((item) => item.key)).not.toContain(letter.key);
  // It is the owner's own mark, not a decision: nothing was sent to the project, and its line is still in the log.
  expect(await decisionsNow(page.request)).toEqual(decisionsBefore);
  const log = await logNow(page.request);
  expect(log.events).toHaveLength(linesBefore);
  expect(log.events.some((event) => event.line.id === letter.lineId && event.line.project === letter.project)).toBe(true);

  // Marking it again changes nothing.
  const again = await page.request.post(DESK_SEEN_ROUTE, { data: { project: letter.project, lineId: letter.lineId } });
  expect(again.status()).toBe(200);
  expect(await again.json()).toMatchObject({ outcome: "already_seen" });

  await page.reload();
  await hideTheDevBadge(page);
  await expect(page.getByRole("main")).toHaveAttribute("data-desk-as-of", DECISIONS_HUB_MOMENT);
  await expect(cardOf(page, letter)).toHaveCount(0);
  const canvasAfter = await openPlaza(page);
  await expect(canvasAfter).toHaveAttribute("data-desk-papers", String(before.waitingCount - 1));
});

// ---- A house without a door ----

test("H3: a house that can't take answers gets no buttons, and the desk says so in plain words", async ({ page }) => {
  const price = await waitingItem(page.request, PRICE);
  await openDesk(page);

  const card = cardOf(page, price);
  await expect(card).toContainText(NO_DOOR_NOTE);
  await expect(card).toContainText("You can answerApprove or Reject");
  await expect(waitingList(page).locator("article").getByRole("button", { name: /Approve|Reject/ })).toHaveCount(0);
  await expect(waitingList(page).getByRole("textbox")).toHaveCount(0);
  await expectPlainWordsOnly(page, [price.lineId]);
});
