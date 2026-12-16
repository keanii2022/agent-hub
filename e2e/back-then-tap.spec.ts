// Keani: "a tap right after going back sometimes doesn't register". Back to the street, then tap another house at once.
import { expect, test } from "@playwright/test";
import { bootHub, PHONE_PROJECT, type BootedHub } from "./break-phone/boot";

let hub: BootedHub;
const OTHER = "other-lot";
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub([OTHER]);
});
test.afterAll(async () => hub?.close());

for (const wait of [0, 150, 400]) {
  test(`a house opens on the first tap ${wait} ms after Back`, async ({ page }) => {
    await page.goto(hub.pairLink);
    const first = page.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}: `) });
    await first.tap();
    await expect(page.locator("#house-name")).toHaveText(PHONE_PROJECT);
    await page.getByRole("button", { name: "Back to the houses" }).tap();
    await page.waitForTimeout(wait);
    const other = page.getByRole("button", { name: new RegExp(`^${OTHER}: `) });
    await other.tap({ timeout: 2000 });
    await expect(page.locator("#house-name")).toHaveText(OTHER, { timeout: 3000 });
  });
}
