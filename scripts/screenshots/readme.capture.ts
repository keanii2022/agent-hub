import { expect, test, type Page } from "@playwright/test";
import { FROZEN_HUB_MOMENT } from "../../e2e/frozen-hub";

const FOLDER = "docs/screenshots";

async function hideTheDevBadge(page: Page): Promise<void> {
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
}

test.use({ viewport: { width: 1100, height: 760 } });

test("an ask, through its \"!\"", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?time=4200&scale=2");
  await hideTheDevBadge(page);
  await expect(page.getByRole("img", { name: /plaza at dusk/i })).toHaveAttribute("data-village-as-of", FROZEN_HUB_MOMENT);
  await page.locator("button[data-asker]").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.screenshot({ path: `${FOLDER}/ask-dialog.png` });
});

test("the build board", async ({ page }) => {
  await page.goto("/clipboard");
  await hideTheDevBadge(page);
  await expect(page.getByRole("main")).toHaveAttribute("data-board-from", /./);
  await page.screenshot({ path: `${FOLDER}/build-board.png` });
});
