import { expect, test, type Page } from "@playwright/test";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";

// The stage's Settings sheet (step 156). The crew clock's switch is answered by
// a fake here, so the real launchd clock is never touched. SETTINGS_SHOTS=<folder>
// saves screenshots there.

const PAGE = "/phone/versions/stage/index.html";
let hub: BootedHub;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
  const data = join(hub.root, "data");
  mkdirSync(data, { recursive: true });
  const at = new Date(Date.now() - 60 * 60_000).toISOString();
  appendFileSync(join(data, "hub-log.jsonl"), `${JSON.stringify({ at, kind: "run_finished", project: "kite", job: "clock parallel", outcome: "failed", error: "Error: spawn claude ENOENT" })}\n`);
  // One report per screen, at its own time (a report's id comes from it), so each ticks off its own.
  for (const [index, name] of ["phone", "mac"].entries()) {
    const reportedAt = new Date(Date.now() - (2 + index) * 60 * 60_000).toISOString();
    appendFileSync(join(data, "issues.jsonl"), `${JSON.stringify({ at: reportedAt, text: `The ${name} ring looks blank`, screen: "stage", recent: [] })}\n`);
  }
});
test.afterAll(async () => hub?.close());

async function openSettings(page: Page): Promise<{ problems: string[]; switched: boolean[] }> {
  const switched: boolean[] = [];
  await page.route("**/api/settings/clock", async (route) => {
    const on = (route.request().postDataJSON() as { on: boolean }).on;
    switched.push(on);
    await route.fulfill({ json: { on, canSwitch: true, everyMinutes: 15, done: true, said: "" } });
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
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.locator("#clock-sub")).not.toHaveText("Checking…");
  await expect(page.locator("#settings")).not.toContainText("pager");
  return { problems, switched };
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.SETTINGS_SHOTS) return;
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(process.env.SETTINGS_SHOTS, `${name}.png`) });
}

for (const [name, look] of [
  ["phone", iPhone15],
  ["mac", { viewport: { width: 1440, height: 900 } }],
] as const) {
  test.describe(`on a ${name}`, () => {
    test.use({ ...look });

    test("shows the rows and flips the crew clock through the hub", async ({ page }) => {
      const { problems, switched } = await openSettings(page);
      const sheet = page.locator("#settings");
      const clock = sheet.getByRole("switch", { name: "Crew clock" });
      await expect(clock).toBeEnabled();
      const was = (await clock.getAttribute("aria-checked")) === "true";
      await expect(sheet.getByRole("button", { name: /What the crew may do/ })).toBeVisible();
      await expect(sheet.getByRole("button", { name: /Something's off/ })).toBeVisible();
      await shoot(page, `${name}-settings`);

      await clock.click();
      await expect(clock).toHaveAttribute("aria-checked", String(!was));
      expect(switched).toEqual([!was]);

      await sheet.getByRole("button", { name: /What the crew may do/ }).click();
      await expect(sheet.locator("#crew-lines")).toContainText("Change files in its own project");
      await expect(sheet.locator("#crew-lines")).toContainText("Force push");
      await expect(sheet.locator("#crew-lines")).toContainText("Off means they ask you first.");
      await shoot(page, `${name}-crew`);

      await sheet.getByRole("button", { name: "Close settings" }).click();
      await expect(sheet).toBeHidden();
      expect(problems).toEqual([]);
    });

    test("a Can line switches off and back on; a Never line has only a lock", async ({ page }) => {
      const { problems } = await openSettings(page);
      const sheet = page.locator("#settings");
      await sheet.getByRole("button", { name: /What the crew may do/ }).click();
      const lines = sheet.locator("#crew-lines");
      await expect(lines.getByRole("switch")).toHaveCount(4);
      const tests = lines.getByRole("switch", { name: "Run the project's tests" });
      await expect(tests).toHaveAttribute("aria-checked", "true");

      await tests.click();
      await expect(tests).toHaveAttribute("aria-checked", "false");
      await page.reload();
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await sheet.getByRole("button", { name: /What the crew may do/ }).click();
      await expect(tests).toHaveAttribute("aria-checked", "false");
      await shoot(page, `${name}-crew-off`);

      await tests.click();
      await expect(tests).toHaveAttribute("aria-checked", "true");

      const forcePush = lines.locator(".never li", { hasText: "Force push" });
      await expect(forcePush.getByRole("img", { name: "Locked" })).toBeVisible();
      await expect(lines.locator(".never").getByRole("switch")).toHaveCount(0);
      await expect(lines.locator(".never button")).toHaveCount(0);
      expect(problems).toEqual([]);
    });

    test("something's off opens the workshop: tick a report off, say what's off", async ({ page }) => {
      const { problems } = await openSettings(page);
      const sheet = page.locator("#settings");
      await sheet.getByRole("button", { name: /Something's off/ }).click();
      await expect(sheet.locator("#ws-list")).toContainText("ENOENT");
      await expect(sheet.locator("#ws-list")).toContainText(`The ${name} ring looks blank`);
      await shoot(page, `${name}-workshop`);

      await sheet.getByRole("button", { name: `Tick off as fixed: You reported: The ${name} ring looks blank` }).click();
      await expect(sheet.locator("#ws-list")).not.toContainText(`The ${name} ring looks blank`);

      await sheet.getByRole("button", { name: "Say what's off" }).click();
      await expect(page.locator("#fix-chat").getByRole("heading")).toHaveText("What's off?");
      await page.locator("#fix-chat").getByRole("button", { name: "Close" }).click();

      await sheet.getByRole("button", { name: "Back to settings" }).click();
      await expect(sheet.getByRole("switch", { name: "Crew clock" })).toBeVisible();
      expect(problems).toEqual([]);
    });
  });
}

test.describe("with the Projects sheet", () => {
  test.use({ ...iPhone15 });

  test("Fix this opens its fix chat, and the line keeps saying how far it is (step 190)", async ({ page }) => {
    const item = { id: "one", title: "A run failed", detail: "The build stopped.", lastAt: "2026-12-21T09:00:00Z" };
    const at = "2026-12-21T10:00:00Z";
    const text = "A run failed. The build stopped.";
    let fix: Record<string, unknown> | null = null;
    const asked: unknown[] = [];
    await page.route("**/api/workshop", (route) => route.fulfill({ json: { checkedAt: at, items: fix?.state === "live" ? [] : [fix === null ? item : { ...item, fix: { id: fix.id, state: fix.state } }] } }));
    await page.route(/\/api\/fixes(\/.*)?$/, (route) => route.fulfill({ json: new URL(route.request().url()).pathname === "/api/fixes" ? { fixes: fix === null ? [] : [fix], live: null } : fix }));
    await page.route("**/api/workshop/fix", (route) => {
      asked.push(route.request().postDataJSON());
      fix = { id: "rabc1234", text, screen: "Something's off", at, updatedAt: at, state: "working", note: "", waitsFor: null, messages: [{ who: "you", text, at }], progress: { step: "looking", doing: "Reading the log", minutes: 0, unread: 0 }, pictures: { before: null, after: null } };
      return route.fulfill({ json: { sent: true, fix: "rabc1234" } });
    });
    const { problems } = await openSettings(page);
    await page.locator("#workshop-open").click();
    await page.getByRole("button", { name: "Fix this: A run failed" }).click();
    const chat = page.locator("#fix-chat");
    await expect(chat).toContainText("Reading the log");
    await expect(chat.locator(".fix-steps .now")).toHaveText("Looking");
    await shoot(page, "fix-started");
    expect(asked).toEqual([{ id: "one" }]);

    fix = { ...fix!, progress: { step: "building", doing: null, minutes: 3, unread: 0 } };
    await expect(chat.locator(".fix-steps .now")).toHaveText("Building", { timeout: 10_000 });
    await chat.getByRole("button", { name: "Close" }).click();
    await expect(page.locator("#ws-list")).toContainText("Building the fix · 3 min");
    await expect(page.getByRole("button", { name: "Fix this: A run failed" })).toHaveCount(0);
    await shoot(page, "fix-on-the-list");
    await page.getByRole("button", { name: "Open the fix: A run failed" }).click();
    fix = { ...fix!, state: "live", progress: null };
    await expect(page.locator("#ws-list")).toContainText("Nothing's broken right now.", { timeout: 10_000 });
    expect(problems).toEqual([]);
  });

  test("only one sheet is up at a time", async ({ page }) => {
    await openSettings(page);
    await page.getByRole("button", { name: "Projects" }).click();
    await expect(page.locator("#settings")).toBeHidden();
    await expect(page.locator("#sheet")).toBeVisible();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.locator("#sheet")).toBeHidden();
    await expect(page.locator("#settings")).toBeVisible();
  });

  test("the stage has sound, on until it's turned off, and the off is kept", async ({ page }) => {
    const ambience = page.waitForRequest(/\/widget\/sounds\/ambient\.m4a$/);
    const opening = page.waitForRequest(/\/widget\/sounds\/open\.wav$/);
    const { problems } = await openSettings(page);
    await Promise.all([ambience, opening]);
    const sound = page.locator("#settings").getByRole("switch", { name: "Sound" });
    await expect(sound).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("#sound-sub")).toHaveText("On · ambience, taps and transitions");
    await shoot(page, "sound-on");
    await sound.click();
    await expect(sound).toHaveAttribute("aria-checked", "false");
    await page.reload();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(sound).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("#sound-sub")).toHaveText("Off");
    expect(problems).toEqual([]);
  });
});
