import { expect, test, type Locator, type Page } from "@playwright/test";
import { DESK_DECISIONS_ROUTE, type DeskDecisions } from "../lib/decisions/words";
import { noDoorWordsFor } from "../lib/village/asks/words";
import { villageHouses } from "../lib/village/houses";
import { expectTheFrozenVillage } from "./frozen-hub";

const TEAM_PROJECT = villageHouses[1].project as string;

// Step 46: an agent with an ask stands outside its door with a yellow "!",
// walks up when picked, and asks in an RPG dialog with big stamps.

async function openPlaza(page: Page, { houseTakesAnswers = true } = {}): Promise<Locator> {
  // No house in the test village can take answers, so the page alone is told the team house can, to show its stamps.
  if (houseTakesAnswers) {
    await page.route(`**${DESK_DECISIONS_ROUTE}`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const real = (await (await route.fetch()).json()) as DeskDecisions;
      return route.fulfill({ json: { ...real, canAnswer: [TEAM_PROJECT] } });
    });
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?time=4200&scale=2");
  // The development server adds its own floating badge, which is not part of the page.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  const canvas = page.getByRole("img", { name: /plaza at dusk/i });
  await expectTheFrozenVillage(canvas);
  await expect(askers(page).first()).toBeAttached();
  return canvas;
}

function askers(page: Page): Locator {
  return page.locator("button[data-asker]");
}

/** An agent whose ask's choices fit the stamps, so its dialog shows the type's own words. */
function teamAsker(page: Page): Locator {
  return page.locator(`button[data-asker^="${TEAM_PROJECT}/"]`).first();
}

function dialog(page: Page): Locator {
  return page.getByRole("dialog").first();
}

test("an agent with an ask stands outside with a yellow mark over its head", async ({ page }) => {
  const canvas = await openPlaza(page);
  await expect(askers(page).first()).toHaveAccessibleName(/has (an ask|\d+ asks) for you$/);
  await expect(canvas).toHaveScreenshot("asks-in-the-village-2x.png", { maxDiffPixels: 0, threshold: 0 });
});

test("picking an agent opens its dialog over the dimmed village, and Escape closes it", async ({ page }) => {
  await openPlaza(page);
  const asker = teamAsker(page);
  await asker.click();
  const box = dialog(page);
  await expect(box).toBeVisible();
  const stamps = box.locator(".ask-stamp");
  await expect(stamps.first()).toBeFocused();
  expect(await stamps.count()).toBeGreaterThanOrEqual(2);
  await expect(box.locator("[data-stamp=go]")).toHaveCount(1);
  await expect(box.locator("[data-stamp=no]")).toHaveCount(1);
  await expect(box.getByText("DEMO")).toHaveCount(0);
  await expect(page).toHaveScreenshot("ask-dialog.png", { maxDiffPixelRatio: 0.01 });

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(asker).toBeFocused();
});

test("an ask from a house that can't take answers says so, and offers no stamps", async ({ page }) => {
  await openPlaza(page, { houseTakesAnswers: false });
  await teamAsker(page).click();
  const box = dialog(page);
  await expect(box.getByText(noDoorWordsFor(TEAM_PROJECT))).toBeVisible();
  await expect(box.locator(".ask-stamp")).toHaveCount(0);
});

test("the preview unrolls the whole letter with the same stamps", async ({ page }) => {
  await openPlaza(page);
  await teamAsker(page).click();
  await expect(dialog(page).locator(".ask-stamp").first()).toBeVisible();
  const stampWords = await dialog(page).locator(".ask-stamp").allTextContents();
  await dialog(page).getByRole("button", { name: /^Read the whole letter/ }).click();
  const letter = page.locator(".ask-letter");
  await expect(letter).toBeVisible();
  await expect(letter.getByText("FROM:")).toBeAttached();
  expect(await letter.locator(".ask-stamp").allTextContents()).toEqual(stampWords);
  await expect(page).toHaveScreenshot("ask-letter.png", { maxDiffPixelRatio: 0.01 });

  await page.keyboard.press("Escape");
  await expect(letter).toHaveCount(0);
  await expect(dialog(page).getByRole("button", { name: /^Read the whole letter/ })).toBeFocused();
});

test("the keyboard reaches an agent with an ask and works its dialog", async ({ page }) => {
  await openPlaza(page);
  const asker = askers(page).first();
  await asker.focus();
  await page.keyboard.press("Enter");
  const box = dialog(page);
  await expect(box.locator(".ask-stamp").first()).toBeFocused();
  // Tab goes round the dialog's own controls, never out to the village behind it.
  for (let press = 0; press < 8; press += 1) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest("[role=dialog]") !== null)).toBe(true);
  }
});

test("a stamp that needs a note opens the note box first, and nothing is sent without one", async ({ page }) => {
  await openPlaza(page);
  await askers(page).first().click();
  const box = dialog(page);
  let sent = false;
  await page.route("**/api/desk/decisions", (route) => {
    if (route.request().method() === "POST") sent = true;
    return route.fallback();
  });
  await box.locator("[data-stamp=no]").click();
  const note = box.getByRole("textbox");
  await expect(note).toBeFocused();
  await box.locator(".ask-note [data-stamp=no]").click();
  await expect(box.getByRole("alert")).toHaveText("Write a note first. Nothing was sent.");
  expect(sent).toBe(false);
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(box).toBeVisible();
});

/** Answers the next decision the page sends with this, so nothing reaches the hub's record. */
async function projectWillSay(page: Page, outcome: string, reason: string | null, status: number): Promise<void> {
  await page.route("**/api/desk/decisions", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const sent = route.request().postDataJSON() as { project: string; lineId: string; choice: string };
    return route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify({
        outcome,
        words: "Invented for this test.",
        answer: {
          ...sent,
          note: null,
          decidedAt: "2026-10-05T14:07:31Z",
          projectSaid: outcome === "refused_by_project" ? "refused" : null,
          reason,
        },
      }),
    });
  });
}

test("a no from the project shows in the village, short and in its own words", async ({ page }) => {
  await openPlaza(page);
  await projectWillSay(page, "refused_by_project", "The printer is closed on Sundays.", 200);
  const asker = teamAsker(page);
  const name = (await asker.getAttribute("data-asker")) as string;
  await expect(asker).toHaveAccessibleName(/has 2 asks for you$/);
  await asker.click();
  await dialog(page).locator("[data-stamp=go]").click();
  await expect(dialog(page).getByRole("status")).toHaveText(`${TEAM_PROJECT} said no: The printer is closed on Sundays.`);
  await dialog(page).getByRole("button", { name: "OK" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // It had its one answer (H6): that ask is no longer brought to the owner, and the agent's other ask still is.
  await expect(page.locator(`button[data-asker="${name}"]`)).toHaveAccessibleName(/has an ask for you$/);
});

test("a door that doesn't open shows in the village, and says nothing was sent", async ({ page }) => {
  await openPlaza(page);
  await projectWillSay(page, "door_down", null, 503);
  await teamAsker(page).click();
  await dialog(page).locator("[data-stamp=go]").click();
  await expect(dialog(page).getByRole("status")).toHaveText(
    `${TEAM_PROJECT}'s door is shut. Nothing was sent; decide it in ${TEAM_PROJECT} itself.`,
  );
});

// C's break tests (2026-12-09).

test("a double-click on a stamp sends one decision, not two (H6)", async ({ page }) => {
  await openPlaza(page);
  let posts = 0;
  await page.route("**/api/desk/decisions", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    const sent = route.request().postDataJSON() as { project: string; lineId: string; choice: string };
    // Slow, so the second click lands while the first is still in flight.
    await new Promise((resolve) => setTimeout(resolve, 800));
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        outcome: "accepted",
        words: "Invented for this test.",
        answer: { ...sent, note: null, decidedAt: "2026-10-05T14:07:31Z", projectSaid: "accepted", reason: null },
      }),
    });
  });
  await teamAsker(page).click();
  const go = dialog(page).locator("[data-stamp=go]");
  await go.dblclick();
  await go.click({ force: true, timeout: 2000 }).catch(() => {});
  await expect(dialog(page).getByRole("status")).toBeVisible({ timeout: 15_000 });
  expect(posts).toBe(1);
});

test("a note of only spaces and newlines is refused like an empty one, and nothing is sent", async ({ page }) => {
  await openPlaza(page);
  await askers(page).first().click();
  const box = dialog(page);
  let sent = false;
  await page.route("**/api/desk/decisions", (route) => {
    if (route.request().method() === "POST") sent = true;
    return route.fallback();
  });
  await box.locator("[data-stamp=no]").click();
  await box.getByRole("textbox").fill("   \n\t  \n");
  await box.locator(".ask-note [data-stamp=no]").click();
  await expect(box.getByRole("alert")).toHaveText("Write a note first. Nothing was sent.");
  expect(sent).toBe(false);
});

test("Escape peels one layer at a time: note box, then letter, then dialog", async ({ page }) => {
  await openPlaza(page);
  const asker = askers(page).first();
  await asker.click();
  const box = dialog(page);
  await box.getByRole("button", { name: /^Read the whole letter/ }).click();
  const letter = page.locator(".ask-letter");
  await expect(letter).toBeVisible();
  await letter.locator("[data-stamp=no]").first().click();
  const note = page.getByRole("textbox");
  await expect(note).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(letter).toBeVisible();
  await expect(letter.locator(".ask-stamp").first()).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(letter).toHaveCount(0);
  await expect(box.getByRole("button", { name: /^Read the whole letter/ })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(asker).toBeFocused();
});
