import { writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { fixFolderOf } from "../../lib/hub/fix-chats";
import { createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import { inventedHub, PNG, type InventedHub } from "./fix-mode-fixture";

// /api/fixes and everything under it (step 179), over an invented repo with no real claude, launchd or phone.

let hub: InventedHub;
let server: Server;
let port: number;
let cookie: string;
let wentLive: string[];

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

type Answer = { status: number; type: string; bytes: Buffer; body: any; cookie: string };
function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  return new Promise((done, fail) => {
    const asked = httpRequest(
      { host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...(method === "POST" && { origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }), ...(cookie && { cookie }), ...headers } },
      (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part: Buffer) => parts.push(part));
        response.on("end", () => {
          const bytes = Buffer.concat(parts);
          const type = response.headers["content-type"] ?? "";
          done({ status: response.statusCode ?? 0, type, bytes, body: type.startsWith("application/json") ? JSON.parse(bytes.toString("utf8")) : null, cookie: (response.headers["set-cookie"]?.[0] ?? "").split(";")[0] });
        });
      },
    );
    asked.on("error", fail);
    asked.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

beforeEach(async () => {
  hub = inventedHub();
  hub.setNow(new Date());
  wentLive = [];
  cookie = "";
  port = await freePort();
  const tokenFile = join(hub.data, "phone-token");
  const token = tokenOrNew(tokenFile);
  const files = { phone: join(hub.root, "phone"), widget: join(hub.root, "widget"), village: join(hub.root, "village") };
  server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow: hub.desk, files, hall: { hubFolder: hub.hubFolder }, fixes: { goLive: ({ id }) => void wentLive.push(id) } });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  cookie = (await call("POST", "/api/pair", { token })).cookie;
});
afterEach(async () => {
  await new Promise((done) => server.close(done));
  hub.close();
});

it("takes a line, lets the owner talk, shows the pictures and waits for the yes", async () => {
  const made = await call("POST", "/api/fixes", { text: "The ring is red", screen: "stage" });
  expect(made.status).toBe(200);
  const { id } = made.body;
  expect(made.body).toEqual({
    id,
    text: "The ring is red",
    screen: "stage",
    at: expect.any(String),
    updatedAt: expect.any(String),
    state: "working",
    note: "Hexx is on it.",
    waitsFor: null,
    messages: [{ who: "you", text: "The ring is red", at: expect.any(String) }],
    progress: { step: "looking", doing: null, minutes: 0, unread: 0 },
    pictures: { before: null, after: null },
  });
  expect((await call("POST", `/api/fixes/${id}/yes`, {})).status).toBe(409);
  const added = (await call("POST", `/api/fixes/${id}/say`, { text: "Make it teal" })).body;
  expect(added.messages).toHaveLength(2);
  expect(added.progress.unread).toBe(1);
  hub.commit("ring.js", "teal\n", hub.worktreeOf(id));
  hub.endRun("FIXED: blue");
  expect((await call("GET", `/api/fixes/${id}`)).body.state).toBe("working");
  writeFileSync(join(hub.worktreeOf(id), ".fix-pictures", "after.png"), PNG);
  hub.endRun("The ring took the old colour. It's teal now.\nFIXED: The ring is teal.");

  const list = await call("GET", "/api/fixes");
  expect(list.body.live).toBe(hub.liveSha);
  expect(list.body.fixes).toHaveLength(1);
  const [ready] = list.body.fixes;
  expect(ready).toMatchObject({ id, state: "ready", progress: null, pictures: { before: null } });
  const picture = await call("GET", ready.pictures.after);
  expect(picture).toMatchObject({ status: 200, type: "image/png" });
  expect(picture.bytes).toEqual(PNG);
  expect((await call("GET", `/api/fixes/${id}/before.png`)).status).toBe(404);

  expect(wentLive).toEqual([]);
  expect((await call("POST", `/api/fixes/${id}/yes`, {})).body.state).toBe("going-live");
  expect(wentLive).toEqual([id]);
  const twice = await call("POST", `/api/fixes/${id}/yes`, {});
  expect(twice.status).toBe(409);
  expect(twice.body.reason).toEqual(expect.any(String));
});

it("drops a fix", async () => {
  const { id } = (await call("POST", "/api/fixes", { text: "x", screen: "stage" })).body;
  expect((await call("POST", `/api/fixes/${id}/drop`, {})).body.state).toBe("dropped");
  expect((await call("POST", `/api/fixes/${id}/say`, { text: "wait" })).status).toBe(409);
});

it("turns down empty words, unknown fixes and ids that aren't ids", async () => {
  expect((await call("POST", "/api/fixes", { text: " ", screen: "stage" })).status).toBe(400);
  expect((await call("POST", "/api/fixes", { text: 5 })).status).toBe(400);
  const { id } = (await call("POST", "/api/fixes", { text: "x", screen: "stage" })).body;
  expect((await call("POST", `/api/fixes/${id}/say`, {})).status).toBe(400);
  writeFileSync(join(fixFolderOf(hub.data, id), "before.png"), "a secret that isn't a picture at all, really");
  for (const path of ["/api/fixes/rzzzzzzzz", "/api/fixes/..%2f..%2fphone-token", "/api/fixes/%2e%2e", `/api/fixes/${id}/fix.json`, `/api/fixes/${id}/before.png`, `/api/fixes/${id}/before.png/x`, "/api/fixes/"]) {
    const answer = await call("GET", path);
    expect(answer.status, path).toBe(404);
    expect(answer.body.reason, path).toEqual(expect.any(String));
  }
});

it("keeps fix mode behind pairing and away from other sites", async () => {
  const paired = cookie;
  cookie = "";
  expect((await call("GET", "/api/fixes")).status).toBe(401);
  expect((await call("POST", "/api/fixes", { text: "x" })).status).toBe(401);
  cookie = paired;
  expect((await call("POST", "/api/fixes", { text: "x" }, { origin: "https://evil.example" })).status).toBe(403);
  expect(hub.launched).toEqual([]);
});
