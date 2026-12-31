import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HUB_PROJECT_COMMANDS_VARIABLE } from "../../lib/hub/real-feeds";
import { SIGNED_OUT_WORDS } from "../../lib/hub/signed-out";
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
let projectFolder = "";
let claudeHome = "";

const PROJECT_COMMAND = `
import { readFileSync, writeFileSync } from "node:fs";
if (process.argv[2] === "list") process.stdout.write(readFileSync("posts.txt", "utf8"));
else {
  const answer = JSON.parse(readFileSync(0, "utf8"));
  if (answer.choice === "change") {
    const posts = readFileSync("posts.txt", "utf8").trim().split("\\n").map((line) => JSON.parse(line));
    writeFileSync("posts.txt", posts.map((post) => JSON.stringify(post.id === answer.id ? { ...post, state: "changing", note: answer.note } : post) + "\\n").join(""));
  }
  console.log(JSON.stringify({ accepted: true, reason: "It goes out Thursday." }));
}
`;

/** A made-up Mars: she does what the file "mars" beside the posts says. */
const MADE_UP_MARS = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync("mars-runs.jsonl", JSON.stringify(args) + "\\n");
const say = (...content) => console.log(JSON.stringify({ type: "assistant", message: { content } }));
const until = async (file) => { while (!existsSync(file)) await new Promise((done) => setTimeout(done, 20)); };
say({ type: "text", text: "Reading it" });
say({ type: "tool_use", name: "Edit", input: {} });
say({ type: "text", text: "Writing it shorter" });
await until("go-on");
const plan = readFileSync(args.includes("sora") ? "sora" : "mars", "utf8");
if (plan === "finish") {
  const posts = readFileSync("posts.txt", "utf8").trim().split("\\n").map((line) => JSON.parse(line));
  writeFileSync("posts.txt", posts.map((post) => JSON.stringify(post.state === "changing" ? { ...post, state: "waiting", version: "v-new", note: null } : post) + "\\n").join(""));
}
const last = plan === "finish" ? "READY: Shorter now." : plan;
say({ type: "text", text: last });
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: last }));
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
  projectFolder = folder;
  claudeHome = hub.environment.CLAUDE_CONFIG_DIR!;
  writeFileSync(join(folder, "posts.mjs"), PROJECT_COMMAND);
  writeFileSync(join(folder, "posts.txt"), linesOf([WAITING_POST, SCHEDULED_POST]));
  mkdirSync(join(folder, "posts", WAITING_POST.media.file, ".."), { recursive: true });
  writeFileSync(join(folder, "posts", WAITING_POST.media.file), "made-up clip");
  const street = [{ project: PHONE_PROJECT, folder }];
  const [house] = houseListOf(street);
  const commands = { folder, asks: [], decide: [], posts: { media: "posts", list: [process.execPath, "posts.mjs", "list"], answer: [process.execPath, "posts.mjs", "answer"], change: { agent: "mars", guide: "posts/README.md", file: "post.json", ready: ["node", "posts.mjs", "ready"], picture: { agent: "sora", reads: [join(root, "pieces")] } } } };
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

describe("sending a post back starts Mars (step 187)", () => {
  const NOTE = "Make it more subtle.";
  const asked = { project: PHONE_PROJECT, id: WAITING_POST.id, version: WAITING_POST.version };
  const sendBack = () => call("POST", "/api/posts/answer", { ...asked, choice: "change", note: NOTE });
  const postNow = async () => (await call("GET", "/api/posts")).body.posts.find((post: { id: string }) => post.id === WAITING_POST.id);
  const marsWill = (plan: string) => writeFileSync(join(projectFolder, "mars"), plan);
  const letHerGoOn = () => writeFileSync(join(projectFolder, "go-on"), "");
  const runs = () => readFileSync(join(projectFolder, "mars-runs.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]);

  beforeEach(() => {
    const script = join(root, "made-up-mars.mjs");
    writeFileSync(script, MADE_UP_MARS);
    writeFileSync(join(root, "bin", "claude"), `#!${process.execPath}\nimport(${JSON.stringify(script)});\n`);
  });

  it("H10: shows how far she is from what she did, then the new version with the note it answers", async () => {
    marsWill("finish");
    expect((await sendBack()).body.outcome).toBe("accepted");
    await vi.waitFor(async () => expect((await postNow()).change).toEqual({ state: "working", who: "Mars", note: NOTE, step: "building", doing: "Writing it shorter", minutes: 0 }), 8_000);
    letHerGoOn();
    await vi.waitFor(async () => expect(await postNow()).toMatchObject({ state: "waiting", version: "v-new", change: { state: "done", note: NOTE } }), 8_000);
  });

  it("H3: gives her only this post's own words to change and one command to run", async () => {
    marsWill("finish");
    await sendBack();
    await vi.waitFor(() => expect(runs()).toHaveLength(1), 8_000);
    const [args] = runs();
    const after = (flag: string) => args![args!.indexOf(flag) + 1]!;
    expect([after("--agent"), after("--tools")]).toEqual(["mars", "Read,Edit,Bash"]);
    expect(args).toContain("--strict-mcp-config");
    const [files, commands] = JSON.parse(after("--settings")).hooks.PreToolUse;
    expect(files.hooks[0].command).toContain(`posts/${WAITING_POST.id}/post.json' '--read'`);
    expect(commands).toMatchObject({ matcher: "Bash", hooks: [{ command: expect.stringContaining(`'node posts.mjs ready ${WAITING_POST.id}'`) }] });
    letHerGoOn();
  });

  it("says why she's stuck, and Try again starts her once more", async () => {
    marsWill("NEEDS YOU: That needs a new clip.");
    letHerGoOn();
    await sendBack();
    await vi.waitFor(async () => expect((await postNow()).change).toEqual({ state: "stuck", who: "Mars", note: NOTE, why: "That needs a new clip." }), 8_000);
    marsWill("finish");
    expect((await call("POST", "/api/posts/start", asked)).body).toEqual({ outcome: "started", words: "" });
    await vi.waitFor(async () => expect((await postNow()).change).toEqual({ state: "done", note: NOTE }), 8_000);
    expect(runs()).toHaveLength(2);
  });

  it("never takes her word for it: ready without a new version is stuck", async () => {
    marsWill("READY: All done.");
    letHerGoOn();
    await sendBack();
    await vi.waitFor(async () => expect((await postNow()).change).toMatchObject({ state: "stuck", why: "She said it's ready, but the new version didn't come back." }), 8_000);
  });

  it("passes the picture on to Sora, who gets his workshop, his two commands and nothing else (step 192)", async () => {
    marsWill("FOR SORA: The same window, with the lamp off.");
    writeFileSync(join(projectFolder, "sora"), "NEEDS YOU: I need a real photo of the lamp.");
    letHerGoOn();
    await sendBack();
    await vi.waitFor(async () => expect((await postNow()).change).toEqual({ state: "stuck", who: "Sora", note: NOTE, why: "I need a real photo of the lamp." }), 8_000);
    expect(runs()).toHaveLength(2);
    const sora = runs()[1]!;
    const after = (flag: string) => sora[sora.indexOf(flag) + 1]!;
    expect([after("--agent"), after("--tools")]).toEqual(["sora", "Read,Write,Edit,Glob,Bash"]);
    expect(sora.find((word) => word.includes("The same window, with the lamp off."))).toContain(NOTE);
    const [files, commands] = JSON.parse(after("--settings")).hooks.PreToolUse;
    const [write, read] = files.hooks[0].command.split("'--read'");
    expect(write).toContain(`post-studio/${PHONE_PROJECT}/${WAITING_POST.id}'`);
    expect(write).toContain(`posts/${WAITING_POST.id}/post.json'`);
    expect(write).not.toContain(`posts/${WAITING_POST.id}'`);
    expect(read).toContain("/pieces'");
    expect(commands.hooks[0].command).toMatch(new RegExp(`post-studio\\.mjs .+ 'node posts\\.mjs ready ${WAITING_POST.id}'$`));

    // Trying again picks up with Sora; Mars already did her half.
    writeFileSync(join(projectFolder, "sora"), "finish");
    await call("POST", "/api/posts/start", asked);
    await vi.waitFor(async () => expect((await postNow()).change).toEqual({ state: "done", note: NOTE }), 8_000);
    expect(runs().map((args) => args[args.indexOf("--agent") + 1])).toEqual(["mars", "sora", "sora"]);
  });

  it("a new note after Sora got stuck goes to Mars first", async () => {
    marsWill("FOR SORA: Lamp off.");
    writeFileSync(join(projectFolder, "sora"), "NEEDS YOU: Which lamp?");
    letHerGoOn();
    await sendBack();
    await vi.waitFor(async () => expect((await postNow()).change).toMatchObject({ state: "stuck", who: "Sora" }), 8_000);
    marsWill("finish");
    await call("POST", "/api/posts/start", { ...asked, note: "Just shorter words then." });
    await vi.waitFor(async () => expect((await postNow()).state).toBe("waiting"), 8_000);
    expect(runs().map((args) => args[args.indexOf("--agent") + 1])).toEqual(["mars", "sora", "mars"]);
  });

  it("a second tap while she works doesn't start another run", async () => {
    marsWill("finish");
    await sendBack();
    await call("POST", "/api/posts/start", asked);
    await vi.waitFor(() => expect(runs()).toHaveLength(1), 8_000);
    letHerGoOn();
    await vi.waitFor(async () => expect((await postNow()).state).toBe("waiting"), 8_000);
    expect(runs()).toHaveLength(1);
  });

  it("H1: starts nothing without a sent-back post, for another version, or for a phone that isn't paired", async () => {
    expect((await call("POST", "/api/posts/start", { ...asked, note: NOTE })).status).toBe(409);
    expect((await call("POST", "/api/posts/start", { ...asked, note: "x".repeat(501) })).status).toBe(400);
    cookie = "";
    expect((await call("POST", "/api/posts/start", { ...asked, note: NOTE })).status).toBe(401);
    expect(() => runs()).toThrow();
  });

  it("says it in plain words when the Mac is signed out of Claude", async () => {
    writeFileSync(join(root, "bin", "claude"), `#!${process.execPath}\nimport(${JSON.stringify(join(import.meta.dirname, "fake-claude.mjs"))});\n`);
    writeFileSync(join(claudeHome, "signed-out"), "");
    await sendBack();
    await vi.waitFor(async () => expect((await postNow()).change).toMatchObject({ state: "stuck", why: SIGNED_OUT_WORDS }), 8_000);
  });
});
