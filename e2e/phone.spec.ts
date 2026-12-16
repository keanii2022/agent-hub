import { devices, expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHONE_PROJECT, writeFakeHub } from "../tests/hub/phone-fixture";

// The hub on the phone (step 61), end to end: the real hub:phone server on an
// invented hub with a fake claude, and an iPhone-sized touch browser. Chromium
// stands in for Safari: the repo installs no WebKit.
const { defaultBrowserType: _safari, ...iPhone } = devices["iPhone 15"];
test.use(iPhone);

const REPO = join(__dirname, "..");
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
  root = mkdtempSync(join(tmpdir(), "agent-hub-phone-e2e-"));
  const hub = writeFakeHub(root, join(REPO, "tests", "hub", "fake-claude.mjs"));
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

test("pair, see the houses, open one, send, get a reply, allow a request, go back", async ({ page }) => {
  await page.goto(pairLink);
  const card = page.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}: resting`) });
  await expect(card).toBeVisible();
  expect(page.url()).not.toContain("#");
  expect(await page.locator("#scene").evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(0);

  await card.tap();
  await expect(page.locator("#house-name")).toHaveText(PHONE_PROJECT);
  const field = page.getByRole("textbox", { name: "Message to the crew" });
  await field.fill("hello there");
  await page.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("You said: hello there");
  await expect(page.locator("#answering")).toContainText("Hexx");

  await field.fill("read the plan");
  await page.getByRole("button", { name: "Send", exact: true }).tap();
  // The plan sits outside the house, so the card names its whole path: Allow approves exactly that.
  const request = page.getByRole("region", { name: /^Jig wants to read \/.*\/shared\/PLAN\.md$/ });
  await expect(request).toBeVisible();
  await expect(page.locator("#answering")).toContainText("Jig needs you");
  const read = await (await page.request.get(new URL(`/api/houses/${PHONE_PROJECT}`, page.url()).href)).json();
  expect(read.approvals[0]).toMatchObject({ risk: "read", words: expect.stringMatching(/^Jig wants to read \/.*\/shared\/PLAN\.md$/) });
  await expect(request.locator(".why")).toHaveCount(0);
  await request.getByRole("button", { name: "Allow", exact: true }).tap();
  await expect(page.locator(".turn.agent").last()).toContainText("I read PLAN.md.");
  await expect(page.locator(".log li").last()).toHaveText(/^Allowed: read \/.*\/shared\/PLAN\.md$/);

  for (const target of await page.locator("#chat button:visible").all()) {
    const box = await target.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }

  await page.getByRole("button", { name: "Back to the houses" }).tap();
  await expect(page.getByRole("button", { name: new RegExp(`^${PHONE_PROJECT}: resting`) })).toBeVisible();
});
