import { expect, test } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "./boot";
import { expectNoSidewaysOverflow, house, mockHub, readOf } from "./mocked";

// Any house's yes/no also pops up big over the whole screen, until Allow or Deny.
test.use(iPhone15);

const ASKING = "p-asking";
const QUIET = "p-quiet";
type Buzzed = { buzzes: unknown[] };
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub([QUIET]);
});
test.afterAll(async () => hub?.close());


test("a house that needs you pops its request up over the street in plain words; Esc doesn't answer; Deny sends no", async ({ page }) => {
  const answers: unknown[] = [];
  await page.addInitScript(() => {
    (window as unknown as Buzzed).buzzes = [];
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: (pattern: unknown) => (window as unknown as Buzzed).buzzes.push(pattern) });
  });
  await mockHub(
    page,
    [house(ASKING, "needs-you"), house(QUIET)],
    { [ASKING]: readOf(ASKING, { running: true, approvals: [{ id: "r1", words: "Hexx wants to read PLAN.md", plain: "Hexx wants to read your plan", risk: "read" }] }) },
    (path, body) => {
      if (path.endsWith("/answer")) answers.push({ path, body });
      return { answered: true };
    },
  );
  await page.goto(hub.origin);
  const popup = page.getByRole("alertdialog", { name: "Hexx wants to read your plan" });
  await expect(popup).toBeVisible();
  await expect(popup).toContainText(ASKING);
  await expectNoSidewaysOverflow(page);
  for (const name of ["Allow", "Deny"]) expect((await popup.getByRole("button", { name, exact: true }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect.poll(() => page.evaluate(() => (window as unknown as Buzzed).buzzes.length)).toBe(1);

  await popup.getByRole("button", { name: "See details" }).click();
  await expect(popup.locator("pre")).toHaveText("Hexx wants to read PLAN.md");
  await page.keyboard.press("Escape");
  await expect(popup).toBeVisible();

  await popup.getByRole("button", { name: "Deny", exact: true }).click();
  await expect(popup).toBeHidden();
  expect(answers).toEqual([{ path: `/api/houses/${ASKING}/answer`, body: { id: "r1", choice: "deny" } }]);
  expect(await page.evaluate(() => (window as unknown as Buzzed).buzzes.length)).toBe(1);
});

test("a cut-short request keeps Allow locked until See details has fetched the whole thing", async ({ page }) => {
  const whole = "Hexx wants to run npm run build && npm run widget:install && touch index.jsx";
  await mockHub(
    page,
    [house(ASKING, "needs-you")],
    { [ASKING]: readOf(ASKING, { running: true, approvals: [{ id: "r2", words: "Hexx wants to run npm run build && …", truncated: true, risk: "change" }] }) },
    (path) => (path.includes("/approvals/") ? { id: "r2", fullWords: whole } : { answered: true }),
  );
  await page.goto(hub.origin);
  const popup = page.getByRole("alertdialog");
  const allow = popup.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeDisabled();
  await popup.getByRole("button", { name: "See details" }).click();
  await expect(popup.locator("pre")).toHaveText(whole);
  await expect(allow).toBeEnabled();
  await allow.click();
  await expect(popup).toBeHidden();
});

test("with no vibrate (iPhone Safari), the pop-up ticks the hidden switch three times without moving focus, and names the asking agent", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: undefined });
    (window as unknown as { ticks: number }).ticks = 0;
    document.addEventListener("click", (event) => {
      if ((event.target as Element).id === "haptic-tick") (window as unknown as { ticks: number }).ticks += 1;
    }, true);
  });
  await mockHub(page, [house(ASKING, "needs-you"), house(QUIET)], {
    [ASKING]: readOf(ASKING, { running: true, answering: { agent: "hexx", display: "Hexx" }, approvals: [{ id: "r1", words: "Hexx wants to read PLAN.md", risk: "read" }] }),
  });
  await page.goto(hub.origin);
  const popup = page.getByRole("alertdialog");
  await expect(popup).toBeVisible();
  await expect(popup.locator(".popup-agent")).toHaveText("Hexx");
  await expect.poll(() => page.evaluate(() => (window as unknown as { ticks: number }).ticks)).toBe(3);
  await expect(popup.getByRole("button", { name: "Deny", exact: true })).toBeFocused();
  expect(await page.locator(".haptic").evaluate((element) => element.getBoundingClientRect().right <= 0)).toBe(true);
});
