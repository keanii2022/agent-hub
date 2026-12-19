import { mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { houseListOf } from "../../lib/hub/street-file";
import { createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import type { CommandRun } from "../../scripts/hub/hub-agent";
import { carryingChatLauncher, type ChatDesk } from "../../scripts/hub/talk-to-house";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";

// /api/settings and /api/settings/clock (step 156), with launchd faked: the real crew clock is never touched.

const temporaryFolders: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

async function settingsHub() {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-settings-"));
  temporaryFolders.push(root);
  const hub = writeFakeHub(root, join(import.meta.dirname, "fake-claude.mjs"));
  const deskNow = (): ChatDesk => {
    const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
    return { street, houses: houseListOf(street), chatsFolder: join(root, "data", "chats"), claudeHome: hub.environment.CLAUDE_CONFIG_DIR, environment: hub.environment, launch: carryingChatLauncher, now: new Date(), notifier: null };
  };
  const ran: string[] = [];
  let loaded = false;
  const run: CommandRun = (program, args) => {
    ran.push([program, ...args].join(" "));
    if (args[0] === "print") return { ok: loaded, output: "" };
    if (args[0] === "bootstrap") loaded = true;
    if (args[0] === "bootout") loaded = false;
    return { ok: true, output: "" };
  };
  const tokenFile = join(root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const port = await freePort();
  const files = { phone: join(root, "phone"), widget: join(root, "widget"), village: join(root, "village") };
  const clock = { folder: join(root, "LaunchAgents"), uid: 501, run };
  const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow, files, hall: { hubFolder: process.cwd() }, clock });
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  let cookie = "";

  function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    return new Promise((done, fail) => {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      const asked = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method,
          path,
          headers: { host: `127.0.0.1:${port}`, ...(method === "POST" && { origin: `http://127.0.0.1:${port}` }), ...(cookie && { cookie }), ...(sent && { "content-type": "application/json" }) },
        },
        (response) => {
          const parts: Buffer[] = [];
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", () => done({ status: response.statusCode ?? 0, body: JSON.parse(Buffer.concat(parts).toString("utf8") || "null") }));
        },
      );
      asked.on("error", fail);
      asked.end(sent);
    });
  }

  const pair = () => new Promise<void>((done, fail) => {
    const asked = httpRequest({ host: "127.0.0.1", port, method: "POST", path: "/api/pair", headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" } }, (response) => {
      response.resume();
      cookie = (response.headers["set-cookie"]?.[0] ?? "").split(";")[0];
      done();
    });
    asked.on("error", fail);
    asked.end(JSON.stringify({ token }));
  });
  return { call, pair, ran };
}

it("reads the settings and switches the crew clock through the runner it was given", async () => {
  const { call, pair, ran } = await settingsHub();
  await pair();
  const read = await call("GET", "/api/settings");
  expect(read.status).toBe(200);
  expect(read.body.clock).toEqual({ on: false, canSwitch: true, everyMinutes: 15 });
  expect(read.body.crew.may.length).toBeGreaterThan(0);
  expect(typeof read.body.pager.words).toBe("string");

  const on = await call("POST", "/api/settings/clock", { on: true });
  expect(on.body).toMatchObject({ on: true, done: true });
  const off = await call("POST", "/api/settings/clock", { on: false });
  expect(off.body).toMatchObject({ on: false, done: true });
  expect(ran.every((line) => line.startsWith("launchctl ") || line.startsWith("osascript "))).toBe(true);

  expect((await call("POST", "/api/settings/clock", { on: "yes" })).status).toBe(400);
});

it("switches a Can line off and on, and nothing else", async () => {
  const { call, pair } = await settingsHub();
  await pair();
  const off = await call("POST", "/api/settings/crew", { switch: "git", on: false });
  expect(off.status).toBe(200);
  expect(off.body.may.find((line: { switch: string }) => line.switch === "git").on).toBe(false);
  expect((await call("GET", "/api/settings")).body.crew.may.find((line: { switch: string }) => line.switch === "git").on).toBe(false);
  const on = await call("POST", "/api/settings/crew", { switch: "git", on: true });
  expect(on.body.may.every((line: { on: boolean }) => line.on)).toBe(true);

  for (const body of [{ switch: "rm", on: true }, { switch: "WebFetch", on: true }, { switch: "never", on: false }, { switch: "git", on: "yes" }, {}]) {
    expect((await call("POST", "/api/settings/crew", body)).status).toBe(400);
  }
});

it("keeps the settings behind pairing", async () => {
  const { call, ran } = await settingsHub();
  expect((await call("GET", "/api/settings")).status).toBe(401);
  expect((await call("POST", "/api/settings/clock", { on: true })).status).toBe(401);
  expect((await call("POST", "/api/settings/crew", { switch: "read", on: false })).status).toBe(401);
  expect(ran).toEqual([]);
});
