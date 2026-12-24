import { expect, test, type Page } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";

// The usage ring beside the fix button (step 179), with /api/usage answered here.
// FIX_SHOTS=<folder> saves screenshots there.

const PAGE = "/phone/versions/stage/index.html";
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());
test.use({ ...iPhone15 });

/** Pictures are taken at the Home Screen app's real size, notch and all. */
async function asInstalled(page: Page): Promise<void> {
  if (!process.env.FIX_SHOTS) return;
  await page.setViewportSize({ width: 393, height: 852 });
  const chrome = await page.context().newCDPSession(page);
  await chrome.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
}

async function openStage(page: Page, usage: unknown, status = 200): Promise<void> {
  await page.route("**/api/fixes", (route) => route.fulfill({ json: { fixes: [], live: null } }));
  await page.route("**/api/usage", (route) => route.fulfill({ status, json: usage }));
  await asInstalled(page);
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await page.goto(`${hub.origin}${PAGE}`);
  await expect(page.locator("body")).not.toHaveClass(/loading/, { timeout: 20_000 });
}

const ring = (page: Page) => page.locator("#usage-open");
const card = (page: Page) => page.locator("#usage-card");
const part = (page: Page, title: string) => card(page).locator(".usage-part").filter({ hasText: title });

const READ = { window: { used: 0.42, resetsAt: inMinutes(130), readAt: inMinutes(-4), crewStopsAt: 0.7 }, week: { used: 0.18, resetsAt: inMinutes(3 * 24 * 60), readAt: inMinutes(-4) } };

async function shoot(page: Page, name: string): Promise<void> {
  if (!process.env.FIX_SHOTS) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.FIX_SHOTS}/${name}.png` });
}

test("fills with the window, and a tap shows both bars, the crew's mark and the reading's age", async ({ page }) => {
  await openStage(page, READ);
  await expect(ring(page)).toHaveAccessibleName("Claude usage: 42% of this window used, read 4 min ago");
  await expect(ring(page).locator(".usage-ring-fill")).toHaveAttribute("stroke-dasharray", "42 100");
  await ring(page).click();
  const now = part(page, "This window");
  await expect(now).toContainText("42% used");
  await expect(now).toContainText("the crew stops here");
  await expect(now).toContainText("read 4 min ago");
  const clock = await page.evaluate((at) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(at)), READ.window.resetsAt);
  await expect(now).toContainText(clock);
  await expect
    .poll(() =>
      now.evaluate((part) => {
        const [bar, mark] = [".usage-bar", ".usage-mark"].map((each) => part.querySelector(each)!.getBoundingClientRect());
        return Math.round(((mark.left + mark.width / 2 - bar.left) / bar.width) * 100);
      }),
    )
    .toBe(70);
  await expect(part(page, "This week")).toContainText("18% used");
  await expect(part(page, "This week")).not.toContainText("the crew stops here");
  await shoot(page, "ring-card");
  await page.keyboard.press("Escape");
  await expect(card(page)).toBeHidden();
  // One thing open at a time.
  await ring(page).click();
  await page.locator("#fix-open").click();
  await expect(card(page)).toBeHidden();
  await expect(page.locator("#fix-chat")).toBeVisible();
});

test("the levels near the crew's stop and near full are said in words too", async ({ page }) => {
  await openStage(page, { ...READ, window: { ...READ.window, used: 0.64 } });
  await ring(page).click();
  await expect(card(page)).toContainText("Close to where the crew stops.");
  await expect(ring(page)).toHaveAttribute("data-level", "near");
  // Amber means something waits on Keani, so the ring never wears it: cool white, then red at 90%.
  await expect(ring(page).locator(".usage-ring-fill")).toHaveCSS("stroke", "rgb(228, 238, 243)");
  await shoot(page, "ring-near");
  await page.unroute("**/api/usage");
  await page.route("**/api/usage", (route) => route.fulfill({ json: { ...READ, window: { ...READ.window, used: 0.94 } } }));
  await page.reload();
  await ring(page).click();
  await expect(card(page)).toContainText("Nearly full.");
  await expect(ring(page).locator(".usage-ring-fill")).toHaveCSS("stroke", "rgb(255, 143, 134)");
  await shoot(page, "ring-card-nearly-full");
});

test("no reading is said, never drawn as nothing used", async ({ page }) => {
  await openStage(page, { window: null, week: null });
  await expect(ring(page)).toHaveAccessibleName("Claude usage: no reading yet");
  await expect(ring(page).locator(".usage-ring-fill")).toBeHidden();
  await expect(ring(page)).not.toContainText("0");
  await ring(page).click();
  await expect(card(page).getByText("No reading yet")).toHaveCount(2);
  await expect(card(page)).not.toContainText("%");
  await shoot(page, "ring-unknown");
});

test("a reading from a window that has ended says it has reset", async ({ page }) => {
  await openStage(page, { ...READ, window: { ...READ.window, used: 0.88, resetsAt: inMinutes(-20), readAt: inMinutes(-95) } });
  await expect(ring(page)).toHaveAccessibleName("Claude usage: this window has reset, no new reading yet");
  await ring(page).click();
  await expect(part(page, "This window")).toContainText("It has reset");
  await expect(part(page, "This window")).toContainText("No new reading since.");
  await expect(part(page, "This window")).not.toContainText("88%");
  await expect(part(page, "This week")).toContainText("18% used");
});

test("an older hub without usage shows no ring", async ({ page }) => {
  await openStage(page, { reason: "Nothing here." }, 404);
  await expect(page.locator("#fix-open")).toBeVisible();
  await expect(ring(page)).toBeHidden();
});

test("the crew at work is never amber: the wrench and the chat's wires stay cool", async ({ page }) => {
  await openStage(page, READ);
  const colours = await page.evaluate(() => {
    const wrench = document.getElementById("fix-open")!;
    wrench.classList.add("working");
    const wires = document.createElement("div");
    wires.innerHTML = '<svg class="chat-wires"><path class="wire-spark" /></svg><div class="chat-embers shown"><i></i></div>';
    document.body.append(wires);
    return [getComputedStyle(wrench.querySelector("svg")!).color, getComputedStyle(wires.querySelector(".wire-spark")!).stroke, getComputedStyle(wires.querySelector("i")!).backgroundImage];
  });
  expect(colours[0]).toBe("rgb(178, 222, 214)");
  expect(colours[1]).toBe("rgb(178, 222, 214)");
  expect(colours.join(" ")).not.toContain("255, 217, 160");
});
