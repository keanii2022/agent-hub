import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HUB_PROJECT_COMMANDS_VARIABLE } from "../../lib/hub/real-feeds";
import { houseListOf } from "../../lib/hub/street-file";
import { createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import { carryingChatLauncher, type ChatDesk } from "../../scripts/hub/talk-to-house";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";
import { linesOf, SCHEDULED_POST, WAITING_POST } from "./posts-fixture";

// The whole way through: a paired phone, the real server, and a made-up project
// whose own command lists its posts and takes the answer.
let root = "";
let server: Server;
let cookie = "";
let port = 0;

const PROJECT_COMMAND = `
import { readFileSync, writeFileSync } from "node:fs";
if (process.argv[2] === "list") process.stdout.write(readFileSync("posts.txt", "utf8"));
else {
  writeFileSync("answered.json", readFileSync(0, "utf8"));
  console.log(JSON.stringify({ accepted: true, reason: "It goes out Thursday." }));
}
`;

function call(method: string, path: string, body?: unknown): Promise<{ status: number; headers: Record<string, unknown>; body: any }> {
  return new Promise((done, fail) => {
    const headers = { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json", ...(cookie && { cookie }) };
    const asked = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (response) => {
      let text = "";
      response.on("data", (part) => (text += part));
      response.on("end", () => done({ status: response.statusCode ?? 0, headers: response.headers, body: text.startsWith("{") ? JSON.parse(text) : text }));
    });
    asked.on("error", fail);
    asked.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

beforeEach(async () => {
  vi.stubEnv(HUB_PROJECT_COMMANDS_VARIABLE, "");
  root = mkdtempSync(join(tmpdir(), "agent-hub-posts-server-"));
  const hub = writeFakeHub(root, join(import.meta.dirname, "fake-claude.mjs"));
  const folder = hub.projectFolder;
  writeFileSync(join(folder, "posts.mjs"), PROJECT_COMMAND);
  writeFileSync(join(folder, "posts.txt"), linesOf([WAITING_POST, SCHEDULED_POST]));
  mkdirSync(join(folder, "posts", WAITING_POST.media.file, ".."), { recursive: true });
  writeFileSync(join(folder, "posts", WAITING_POST.media.file), "made-up clip");
  const street = [{ project: PHONE_PROJECT, folder }];
  const [house] = houseListOf(street);
  const commands = { folder, asks: [], decide: [], posts: { media: "posts", list: [process.execPath, "posts.mjs", "list"], answer: [process.execPath, "posts.mjs", "answer"] } };
  const desk = (): ChatDesk => ({
    street,
    houses: [{ ...house!, commands }],
    chatsFolder: join(root, "data", "chats"),
    claudeHome: hub.environment.CLAUDE_CONFIG_DIR!,
    environment: { ...hub.environment, [HUB_PROJECT_COMMANDS_VARIABLE]: "" },
    launch: carryingChatLauncher,
    now: new Date(),
    notifier: null,
  });
  const tokenFile = join(root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const files = { phone: join(root, "phone"), widget: join(root, "widget"), village: join(root, "village") };
  // The server checks the Host header against its own port, so it needs a real one up front.
  const { createServer } = await import("node:net");
  port = await new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const at = (probe.address() as AddressInfo).port;
      probe.close(() => done(at));
    });
  });
  server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow: desk, files });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  cookie = "";
  const paired = await call("POST", "/api/pair", { token });
  cookie = String((paired.headers["set-cookie"] as string[])[0]).split(";")[0]!;
});

afterEach(async () => {
  await new Promise((done) => server.close(done));
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("posts through the phone's server (step 186)", () => {
  it("shows the posts, plays the clip, and carries the OK to the project's own door", async () => {
    const { status, body } = await call("GET", "/api/posts");
    expect(status).toBe(200);
    expect(body.posts.map((post: { id: string; state: string }) => [post.id, post.state])).toEqual([[WAITING_POST.id, "waiting"], [SCHEDULED_POST.id, "scheduled"]]);
    expect((await call("GET", body.posts[0].mediaUrl)).body).toBe("made-up clip");
    const answered = await call("POST", "/api/posts/answer", { project: PHONE_PROJECT, id: WAITING_POST.id, version: WAITING_POST.version, choice: "ok" });
    expect(answered).toMatchObject({ status: 200, body: { outcome: "accepted", words: "It goes out Thursday." } });
  });

  it("H5: turns away a phone that isn't paired", async () => {
    cookie = "";
    expect((await call("GET", "/api/posts")).status).toBe(401);
    expect((await call("POST", "/api/posts/answer", { project: PHONE_PROJECT, id: WAITING_POST.id, version: WAITING_POST.version, choice: "ok" })).status).toBe(401);
  });
});
