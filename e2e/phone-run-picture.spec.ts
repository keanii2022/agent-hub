import { devices, expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHONE_PROJECT, writeFakeHub } from "../tests/hub/phone-fixture";

// What a run built (step 104), on the real hub:phone server with an invented
// hub: a house whose last run saved a picture shows it on its sheet.
const { defaultBrowserType: _safari, ...iPhone } = devices["iPhone 15"];
test.use(iPhone);

const REPO = join(__dirname, "..");
const PICTURE = "2026-12-14-step-107-heart-house.png";
let server: ChildProcess;
let pairLink = "";
let root = "";

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  root = mkdtempSync(join(tmpdir(), "agent-hub-phone-picture-e2e-"));
  const hub = writeFakeHub(root, join(REPO, "tests", "hub", "fake-claude.mjs"));
  const runs = join(hub.projectFolder, "docs", "screenshots", "runs");
  mkdirSync(runs, { recursive: true });
  copyFileSync(join(REPO, "docs", "screenshots", "runs", PICTURE), join(runs, PICTURE));
  const port = await freePort();
  server = spawn(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/phone-server.ts", "--port", String(port)], {
    cwd: REPO,
    env: { ...process.env, ...hub.environment },
    stdio: ["ignore", "pipe", "inherit"],
  });
  pairLink = await new Promise<string>((done, fail) => {
    let said = "";
    server.stdout?.on("data", (part: Buffer) => {
      said += part.toString("utf8");
      const link = /Pair a phone: (\S+)/.exec(said);
      if (link) done(link[1]);
    });
    server.on("exit", () => fail(new Error(`hub:phone stopped: ${said}`)));
  });
});

test.afterAll(() => {
  server?.kill();
  rmSync(root, { recursive: true, force: true });
});

test("a house whose run saved a picture shows it on its sheet, and it opens", async ({ page }, testInfo) => {
  await page.goto(pairLink);
  await page.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}:`) }).tap();
  await expect(page.locator("#house-name")).toHaveText(PHONE_PROJECT);

  const picture = page.getByRole("link", { name: "What the last run built: open the picture" });
  await expect(picture).toBeVisible();
  await expect(picture).toContainText("What the last run built");
  await expect.poll(() => picture.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

  const served = await page.request.get(new URL((await picture.getAttribute("href"))!, page.url()).href);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("image/png");

  await page.screenshot({ path: testInfo.outputPath("house-sheet.png") });
});
