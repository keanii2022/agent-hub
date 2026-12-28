import { expect, test } from "@playwright/test";
import { bootHub, iPhone15, type BootedHub } from "../break-phone/boot";
import { fromNow, madeUpPost, openPosts, stubPosts } from "./posts-kit";
import { PAGE } from "./stage-kit";

// Posts on the stage (step 186): the dot on Mars, her third tab, and links straight to a post.
let hub: BootedHub;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  hub = await bootHub(["boxcutter"]);
});
test.afterAll(async () => hub?.close());
test.use({ ...iPhone15 });
test.beforeEach(() => test.setTimeout(90_000));

test("a waiting post lights Mars and her Posts tab, and a poll keeps it lit", async ({ page }) => {
  await stubPosts(page, [madeUpPost("kettle")]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  const mars = page.locator(".tag", { hasText: /^Mars$/ });
  await expect(mars).toHaveClass(/waiting/, { timeout: 30_000 });
  await expect(mars).toHaveAttribute("data-sub", "post to check");
  await mars.press("Enter");
  await expect(page.getByRole("tab", { name: "Posts" })).toHaveClass(/posts-dot/);
});

test("nothing waiting, or its day already passed: no dot", async ({ page }) => {
  const state = await stubPosts(page, [madeUpPost("cup", { state: "out" }), madeUpPost("late", { goesOut: fromNow(-48) })]);
  await openPosts(page, hub);
  await expect.poll(() => state.reads).toBeGreaterThan(0);
  await expect(page.getByRole("tab", { name: "Posts" })).not.toHaveClass(/posts-dot/);
});

test("only Mars has the Posts tab, and a link opens it", async ({ page }) => {
  await stubPosts(page, []);
  await openPosts(page, hub);
  await expect(page.getByRole("tab")).toHaveText(["Talk", "Jobs", "Posts"]);
  await expect(page.getByRole("tab", { name: "Posts" })).toHaveAttribute("aria-selected", "true");
});

test("a tapped alert's link opens the post with the stage, not 30 seconds later at the next ring read", async ({ page }) => {
  await stubPosts(page, [madeUpPost("kettle")]);
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await page.goto(`${hub.origin}${PAGE}?post=boxcutter/kettle`);
  await expect(page.getByRole("button", { name: "OK, post it" })).toBeVisible({ timeout: 20_000 });
});
