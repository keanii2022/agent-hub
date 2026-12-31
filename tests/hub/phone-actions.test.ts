import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DecisionOutcome } from "../../lib/decisions/words";
import { houseListOf } from "../../lib/hub/street-file";
import { stampsFor, type Ask } from "../../lib/village/asks";
import type { FeedLine } from "../../lib/feed/format";
import { PHONE_SCREENSHOT_BYTES_AT_MOST, type DecisionRequest } from "../../scripts/hub/phone-actions";
import { cookieValueOf, createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import type { RunToLaunch } from "../../scripts/hub/run-house";
import { ownerTurnOf, PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE, PICTURES_TOO_BIG_TOGETHER_WORDS, screenshotsFolderOf, type ChatDesk, type ChatToLaunch } from "../../scripts/hub/talk-to-house";
import { writeInventedCrew } from "./crew-fixture";

const PROJECT = "kite-shop";
const temporaryFolders: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function askOf(project: string, lineId: string, agent = "Quill"): Ask {
  const line = {
    project,
    id: lineId,
    request: "row-1",
    agent,
    what: "Reply to the kite club",
    details: { draft: "Hi club,\n\nThe red kites are back in stock.\n\nKite shop" },
    choices: [
      { id: "approve", label: "Send it" },
      { id: "reject", label: "Hold it" },
    ],
  } as unknown as FeedLine;
  return {
    kind: "decision",
    line,
    waitedMs: 90_000,
    isUrgent: false,
    key: `${project}/${lineId}`,
    project,
    lineId,
    type: "email",
    stamps: stampsFor(line, "email"),
    from: "Quill",
    title: null,
    preview: "Hi club",
    fullText: "Hi club,\n\nThe red kites are back in stock.\n\nKite shop",
  };
}

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

type Reply = { status: number; body: any };

async function actionHub({ wake = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "agent-hub-phone-actions-"));
  temporaryFolders.push(root);
  const projectFolder = join(root, "Projects", PROJECT);
  mkdirSync(projectFolder, { recursive: true });
  writeInventedCrew(join(root, "claude-home"));
  const street = [{ project: PROJECT, folder: projectFolder }];
  const houses = houseListOf(street).map((house) =>
    wake ? { ...house, wake: { kind: "project command" as const, folder: projectFolder, command: ["npm", "run", "dev"] } } : house,
  );
  const chatLaunch = vi.fn(() => 4242);
  const deskNow = (): ChatDesk => ({
    street,
    houses,
    chatsFolder: join(root, "chats"),
    claudeHome: join(root, "claude-home"),
    environment: { PATH: "" },
    launch: chatLaunch,
    now: new Date(),
    notifier: null,
  });
  const launched: RunToLaunch[] = [];
  const decided: DecisionRequest[] = [];
  const asks = [askOf(PROJECT, "7"), askOf("not-on-street", "8")];
  const actions = {
    asksNow: () => asks,
    decide: async (request: DecisionRequest): Promise<DecisionOutcome> => {
      decided.push(request);
      return { outcome: "accepted", words: "ok", answer: { choice: request.choice } } as unknown as DecisionOutcome;
    },
    runsFolder: join(root, "runs"),
    launch: (run: RunToLaunch) => {
      launched.push(run);
      return process.pid;
    },
  };
  const tokenFile = join(root, "phone-token");
  const token = tokenOrNew(tokenFile);
  const port = await freePort();
  const files = { phone: join(root, "phone"), widget: join(root, "widget"), village: join(root, "village") };
  const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow, files, actions });
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  let cookie = `hub_phone=${cookieValueOf(token)}`;

  function call(method: string, path: string, body?: unknown): Promise<Reply> {
    return new Promise((done, fail) => {
      const sent = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
      const asked = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method,
          path,
          headers: {
            host: `127.0.0.1:${port}`,
            ...(method === "POST" && { origin: `http://127.0.0.1:${port}` }),
            ...(cookie && { cookie }),
            ...(sent && { "content-type": "application/json" }),
          },
        },
        (response) => {
          const parts: Buffer[] = [];
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", () => {
            const text = Buffer.concat(parts).toString("utf8");
            done({ status: response.statusCode ?? 0, body: text.startsWith("{") ? JSON.parse(text) : text });
          });
        },
      );
      asked.on("error", fail);
      asked.end(sent);
    });
  }

  return { root, call, asks, launched, decided, chatLaunch, signOut: () => (cookie = "") };
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);

describe("the phone's actions need the paired cookie", () => {
  it("refuses every action route without it", async () => {
    const hub = await actionHub();
    hub.signOut();
    for (const [method, path, body] of [
      ["GET", "/api/asks"],
      ["POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "approve" }],
      ["GET", "/api/runs"],
      ["POST", `/api/houses/${PROJECT}/run`, { confirm: true }],
      ["POST", `/api/houses/${PROJECT}/attach`, { message: "look", image: PNG.toString("base64") }],
      ["POST", "/api/crew-window/push"],
      ["POST", "/api/crew-window/unpush"],
      ["POST", "/api/class-tests/add", { member: "hexx", ask: "why is it slow?" }],
      ["POST", "/api/class-tests/remove", { test: "added-1" }],
      ["GET", "/api/resumes"],
      ["GET", "/api/resumes/0123456789abcdef"],
      ["GET", "/api/resumes/0123456789abcdef/resume.pdf"],
      ["POST", "/api/resumes", { mine: true }],
      ["POST", "/api/resumes/0123456789abcdef", { job: "x" }],
      ["POST", "/api/resumes/0123456789abcdef/file"],
      ["POST", "/api/resumes/0123456789abcdef/answer"],
      ["POST", "/api/resumes/0123456789abcdef/write"],
      ["POST", "/api/resumes/0123456789abcdef/delete"],
    ] as const) {
      expect((await hub.call(method, path, body)).status, path).toBe(401);
    }
    expect(hub.launched).toEqual([]);
    expect(hub.decided).toEqual([]);
  });
});

describe("resumes on the phone", () => {
  it("adds someone, saves what they said, starts a run only when asked, and deletes them", async () => {
    const hub = await actionHub();
    expect((await hub.call("POST", "/api/resumes", { name: "Sam" })).status).toBe(400);
    const { id } = (await hub.call("POST", "/api/resumes", { name: "Sam", okToSave: true })).body;
    const at = `/api/resumes/${id}`;
    const saved = await hub.call("POST", at, { resume: "Washed dishes at a diner", job: "Dishwasher wanted" });
    expect(saved.body).toMatchObject({ start: "resume", hasFacts: true, running: null });
    expect((await hub.call("GET", "/api/resumes")).body.people).toEqual([{ id, name: "Sam", mine: false, running: false, ready: false, failed: false }]);
    expect((await hub.call("POST", `${at}/write`, {})).status).toBe(409);
    expect((await hub.call("GET", `${at}/resume.pdf`)).status).toBe(404);
    expect(hub.chatLaunch).not.toHaveBeenCalled();
    expect((await hub.call("POST", `${at}/answer`, {})).status).toBe(202);
    expect(hub.chatLaunch).toHaveBeenCalledTimes(1);
    expect((await hub.call("GET", "/api/resumes/..%2f..%2fchats")).status).toBe(404);
  });
});

describe("decision asks on the phone", () => {
  it("lists only street houses' asks, each with its whole draft and every choice", async () => {
    const hub = await actionHub();
    const { status, body } = await hub.call("GET", "/api/asks");
    expect(status).toBe(200);
    expect(body.asks).toHaveLength(1);
    expect(body.asks[0]).toMatchObject({ project: PROJECT, askId: "7", fullText: expect.stringContaining("red kites are back") });
    expect(body.asks[0].choices.map((choice: { id: string }) => choice.id)).toEqual(["approve", "reject"]);
    expect(body.asks[0].choices.find((choice: { id: string }) => choice.id === "reject").needsNote).toBe(true);
  });

  it("refuses an answer to an ask the phone wasn't shown", async () => {
    const hub = await actionHub();
    const reply = await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "approve" });
    expect(reply.status).toBe(409);
    expect(hub.decided).toEqual([]);
  });

  it("refuses unknown houses, asks and choices, and a missing note", async () => {
    const hub = await actionHub();
    await hub.call("GET", "/api/asks");
    expect((await hub.call("POST", "/api/asks/answer", { project: "not-on-street", askId: "8", choice: "approve" })).status).toBe(404);
    expect((await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "99", choice: "approve" })).status).toBe(404);
    expect((await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "post-it" })).status).toBe(400);
    expect((await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "reject", note: "  " })).status).toBe(400);
    expect((await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: 7, choice: "approve" })).status).toBe(400);
    expect(hub.decided).toEqual([]);
  });

  it("sends one picked choice, with its note, to the hub's decision writer", async () => {
    const hub = await actionHub();
    await hub.call("GET", "/api/asks");
    const reply = await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "reject", note: " Not this week. " });
    expect(reply.status).toBe(200);
    expect(reply.body.outcome).toBe("accepted");
    expect(hub.decided).toEqual([{ project: PROJECT, lineId: "7", choice: "reject", note: "Not this week." }]);
  });
});

describe("step 136: a HOLD or EDIT note goes back to the agent who made the ask", () => {
  const readLines = (file: string) => readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));

  it("sends the note back for rework, logs it, keeps it on the agent's shelf, and the fresh ask says v2 and the note", async () => {
    const hub = await actionHub();
    hub.asks[0] = askOf(PROJECT, "7", "big-bro");
    mkdirSync(join(hub.root, "crew-school", "big-bro"), { recursive: true });
    await hub.call("GET", "/api/asks");
    const reply = await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "reject", note: "This sounds way too AI generated" });
    expect(reply.status).toBe(200);
    expect(reply.body.sentBack).toMatchObject({ to: "Big Bro", fromVersion: 1, toVersion: 2, sent: true });
    expect(reply.body.sentBack.words).toBe("Sent back to Big Bro — reworking it with your reason.");
    expect(hub.chatLaunch).toHaveBeenCalledTimes(1);

    const data = join(hub.root, "chats", "..");
    const [sent] = readLines(join(data, "send-backs.jsonl"));
    expect(sent).toMatchObject({ kind: "sent_back", project: PROJECT, request: "row-1", askLineId: "7", agent: "big-bro", to: "Big Bro", note: "This sounds way too AI generated", fromVersion: 1, toVersion: 2, outcome: "reworking" });
    expect(readLines(join(data, "crew-school", "big-bro", "feedback.jsonl"))).toMatchObject([{ stamp: "no", note: "This sounds way too AI generated" }]);
    expect(readLines(join(data, "hub-events.jsonl")).find((event) => event.kind === "sent_back")).toMatchObject({ to: "Big Bro", fromVersion: 1, toVersion: 2 });

    hub.asks[0] = askOf(PROJECT, "7-v2", "big-bro");
    const { body } = await hub.call("GET", "/api/asks");
    expect(body.asks[0].redraft).toEqual({ version: 2, note: "This sounds way too AI generated", stamp: "no" });
    await hub.call("GET", "/api/asks");
    expect(readLines(join(data, "send-backs.jsonl")).filter((entry) => entry.kind === "arrived")).toHaveLength(1);
  });

  it("keeps today's answer for a go: nothing goes back and no run starts", async () => {
    const hub = await actionHub();
    await hub.call("GET", "/api/asks");
    const reply = await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "approve" });
    expect(reply.body).toEqual({ outcome: "accepted", words: "ok", answer: { choice: "approve" } });
    expect(hub.chatLaunch).not.toHaveBeenCalled();
    expect(existsSync(join(hub.root, "send-backs.jsonl"))).toBe(false);
  });
});

describe("step 136b: every card answer that reaches the hub is in its diary", () => {
  it("logs a refused answer with its reason and a taken one with its outcome", async () => {
    const hub = await actionHub();
    await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "approve" });
    await hub.call("GET", "/api/asks");
    await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "reject" });
    await hub.call("POST", "/api/asks/answer", { project: PROJECT, askId: "7", choice: "approve" });
    const events = readFileSync(join(hub.root, "hub-events.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(events.filter((event) => event.kind === "answered").map(({ choice, hadNote, outcome }) => ({ choice, hadNote, outcome }))).toEqual([
      { choice: "approve", hadNote: false, outcome: "Open the ask and read it first." },
      { choice: "reject", hadNote: false, outcome: "Write a note first. Nothing was sent." },
      { choice: "approve", hadNote: false, outcome: "accepted" },
    ]);
  });
});

describe("debriefs on the phone (step 173)", () => {
  it("reads them, off until they're switched on, and only puts back one that's on record", async () => {
    const hub = await actionHub();
    expect(await hub.call("GET", "/api/crew/debriefs")).toMatchObject({ status: 200, body: { on: false, members: {} } });
    expect((await hub.call("POST", "/api/crew/debriefs/put-back", {})).status).toBe(400);
    expect(await hub.call("POST", "/api/crew/debriefs/put-back", { id: "nobody" })).toMatchObject({ status: 409, body: { done: false } });
  });
});

describe("the run button on the phone", () => {
  it("needs a yes, then runs only the house's own wake from the hub's config", async () => {
    const hub = await actionHub();
    expect((await hub.call("POST", `/api/houses/${PROJECT}/run`, {})).status).toBe(400);
    expect(hub.launched).toEqual([]);
    const reply = await hub.call("POST", `/api/houses/${PROJECT}/run`, { confirm: true, command: ["rm", "-rf", "/"], folder: "/" });
    expect(reply.status).toBe(200);
    expect(reply.body.outcome).toBe("started");
    expect(hub.launched).toHaveLength(1);
    expect(hub.launched[0].command).toEqual(["npm", "run", "dev"]);
    expect(hub.launched[0].folder).toContain(join("Projects", PROJECT));
    const runs = await hub.call("GET", "/api/runs");
    expect(runs.body.runs).toEqual([expect.objectContaining({ project: PROJECT, running: true })]);
  });

  it("refuses a house off the street, a house with no wake, and extra path parts", async () => {
    const hub = await actionHub({ wake: false });
    expect((await hub.call("POST", "/api/houses/elsewhere/run", { confirm: true })).status).toBe(404);
    const noWake = await hub.call("POST", `/api/houses/${PROJECT}/run`, { confirm: true });
    expect(noWake.status).toBe(409);
    expect(noWake.body.outcome).toBe("no_way_to_wake");
    expect((await hub.call("POST", `/api/houses/${PROJECT}/run/now`, { confirm: true })).status).toBe(404);
    expect(hub.launched).toEqual([]);
  });
});

describe("pushing the crew past its share from the phone", () => {
  it("needs a window reading, then lets the crew past its share until unpushed", async () => {
    const hub = await actionHub();
    const refused = await hub.call("POST", "/api/crew-window/push");
    expect(refused.status).toBe(409);
    expect(refused.body.pushed).toBe(false);
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    mkdirSync(join(hub.root, "chats"), { recursive: true });
    writeFileSync(join(hub.root, "chats", "window-use.json"), JSON.stringify({ used: 0.7, resetsAt }));
    const pushed = await hub.call("POST", "/api/crew-window/push");
    expect(pushed.status).toBe(200);
    expect(pushed.body).toEqual({ used: 0.7, share: 0.6, resetsAt, paused: false, pushed: true });
    expect((await hub.call("GET", "/api/ledger")).body.crewWindow.pushed).toBe(true);
    const unpushed = await hub.call("POST", "/api/crew-window/unpush");
    expect(unpushed.status).toBe(200);
    expect(unpushed.body).toMatchObject({ paused: true, pushed: false });
  });
});

describe("a screenshot sent from the phone", () => {
  it("keeps a real PNG or JPEG where the widget keeps them, under a name the hub picks, and sends it", async () => {
    for (const [image, extension] of [[PNG, ".png"], [JPEG, ".jpg"]] as const) {
      const hub = await actionHub();
      const reply = await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "this button", image: image.toString("base64"), path: "/etc/passwd" });
      expect(reply.status).toBe(200);
      expect(reply.body).toMatchObject({ sent: true });
      const kept = readdirSync(screenshotsFolderOf(join(hub.root, "chats"), PROJECT));
      expect(kept).toHaveLength(1);
      expect(kept[0]).toMatch(/^[0-9a-f-]{36}\.(png|jpg)$/);
      expect(kept[0].endsWith(extension)).toBe(true);
      expect(hub.chatLaunch).toHaveBeenCalledOnce();
    }
  });

  it("sends any number of pictures as one message, in order, and the crew's run gets every one", async () => {
    const hub = await actionHub();
    const images = [PNG, JPEG, PNG, JPEG, PNG].map((each) => each.toString("base64"));
    const reply = await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "these screens", images });
    expect(reply.body).toMatchObject({ sent: true });
    expect(readdirSync(screenshotsFolderOf(join(hub.root, "chats"), PROJECT))).toHaveLength(5);
    expect(hub.chatLaunch).toHaveBeenCalledOnce();
    const [launched] = hub.chatLaunch.mock.calls[0] as unknown as [ChatToLaunch];
    const sent = launched.command.find((arg) => arg.startsWith("these screens")) ?? "";
    expect(sent.split("\n\n").slice(1).map((note) => /\.(png|jpg)\. Look at it with the Read tool/.exec(note)?.[1])).toEqual(["png", "jpg", "png", "jpg", "png"]);
    const turn = ownerTurnOf(sent);
    expect(turn).toMatchObject({ who: "you", text: "these screens" });
    expect(turn.who === "you" && turn.screenshots?.map((file) => file.slice(-3))).toEqual(["png", "jpg", "png", "jpg", "png"]);
  });

  it("checks every picture before keeping any, and caps the pictures in one message together", async () => {
    const hub = await actionHub();
    const gif = Buffer.from("GIF89a-not-allowed-here");
    expect((await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "x", images: [PNG.toString("base64"), gif.toString("base64")] })).status).toBe(415);
    const nearlyFull = Buffer.concat([JPEG, Buffer.alloc(PHONE_SCREENSHOT_BYTES_AT_MOST - JPEG.length)]).toString("base64");
    const tooMuch = [...Array.from({ length: PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE / PHONE_SCREENSHOT_BYTES_AT_MOST }, () => nearlyFull), PNG.toString("base64")];
    const refused = await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "x", images: tooMuch });
    expect(refused.status).toBe(413);
    expect(refused.body).toEqual({ sent: false, reason: PICTURES_TOO_BIG_TOGETHER_WORDS });
    expect((await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "x", images: [] })).status).toBe(400);
    expect(existsSync(screenshotsFolderOf(join(hub.root, "chats"), PROJECT))).toBe(false);
    expect(hub.chatLaunch).not.toHaveBeenCalled();
  });

  it("refuses bytes that aren't a PNG or JPEG, broken base64 and oversized pictures", async () => {
    const hub = await actionHub();
    const gif = Buffer.from("GIF89a-not-allowed-here");
    expect((await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "x", image: gif.toString("base64") })).status).toBe(415);
    expect((await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "x", image: "not base64!" })).status).toBe(400);
    const big = Buffer.concat([PNG, Buffer.alloc(PHONE_SCREENSHOT_BYTES_AT_MOST)]);
    expect((await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "x", image: big.toString("base64") })).status).toBe(413);
    const huge = Buffer.concat([PNG, Buffer.alloc(PHONE_SCREENSHOT_BYTES_AT_MOST * 2)]);
    expect((await hub.call("POST", `/api/houses/${PROJECT}/attach`, { message: "x", image: huge.toString("base64") })).status).toBe(413);
    expect((await hub.call("POST", "/api/houses/elsewhere/attach", { message: "x", image: PNG.toString("base64") })).status).toBe(404);
    expect(existsSync(screenshotsFolderOf(join(hub.root, "chats"), PROJECT))).toBe(false);
    expect(hub.chatLaunch).not.toHaveBeenCalled();
  });
});

describe("adding a Classroom test from the phone", () => {
  type Shown = { tests: { id: string; ask: string; added?: boolean }[]; reason?: string };

  it("adds it, starts no run, and removes only what was added", async () => {
    const { call, chatLaunch } = await actionHub();
    const added = await call("POST", "/api/class-tests/add", { member: "hexx", ask: "why is the kite list slow?" });
    expect(added.status).toBe(200);
    const mine = (added.body as Shown).tests.find((test) => test.added);
    expect(mine?.ask).toBe("why is the kite list slow?");
    expect(((await call("GET", "/api/class-tests")).body as Shown).tests).toContainEqual(mine);
    expect((await call("POST", "/api/class-tests/remove", { test: "hall-glitching" })).status).toBe(403);
    const removed = await call("POST", "/api/class-tests/remove", { test: mine?.id });
    expect(removed.status).toBe(200);
    expect((removed.body as Shown).tests.some((test) => test.added)).toBe(false);
    expect(chatLaunch).not.toHaveBeenCalled();
  });

  it("answers a refusal in plain words, and turns away a broken or oversized body", async () => {
    const { call } = await actionHub();
    expect(await call("POST", "/api/class-tests/add", { member: "hexx", ask: " " })).toMatchObject({ status: 400, body: { reason: "Type a question first." } });
    for (const path of ["/api/class-tests/add", "/api/class-tests/remove"]) {
      expect((await call("POST", path, "{nope")).status).toBe(400);
      expect((await call("POST", path, { ask: "a".repeat(200 * 1024) })).status).toBe(413);
    }
  });
});

describe("a video in a crew chat, from the phone", () => {
  const VIDEO_ID = "11111111-1111-4111-8111-111111111111";
  /** One that's already on the Mac, the way the upload leaves it. */
  function keptVideo(root: string): string {
    const folder = join(root, "chat-media", VIDEO_ID);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "about.json"), JSON.stringify({ id: VIDEO_ID, kind: "video", seconds: 39, every: 0.82, across: 4, down: 2, sheets: 1 }));
    writeFileSync(join(folder, "thumb.jpg"), JPEG);
    return folder;
  }

  it("needs the paired cookie to add one or see one", async () => {
    const hub = await actionHub();
    keptVideo(hub.root);
    hub.signOut();
    expect((await hub.call("POST", "/api/chat-media/add", "x")).status).toBe(401);
    expect((await hub.call("GET", `/api/chat-media/${VIDEO_ID}.jpg`)).status).toBe(401);
  });

  it("H12: refuses what isn't a video or picture in plain words", async () => {
    const hub = await actionHub();
    expect(await hub.call("POST", "/api/chat-media/add", "just some words in a file")).toEqual({ status: 422, body: { reason: "Only a video or a picture can go in here." } });
    expect((await hub.call("GET", "/api/chat-media/..%2F..%2Fphone-token.jpg")).status).toBe(404);
  });

  it("hands the stills to a job's chat, and lets that one reply read only their folder", async () => {
    const hub = await actionHub();
    const folder = keptVideo(hub.root);
    expect((await hub.call("GET", `/api/chat-media/${VIDEO_ID}.jpg`)).status).toBe(200);
    expect((await hub.call("POST", `/api/houses/${PROJECT}/send`, { message: "how do we do this?", attached: VIDEO_ID })).body).toMatchObject({ sent: true });
    const { command } = (hub.chatLaunch.mock.calls as unknown as [ChatToLaunch][])[0][0];
    expect(command.at(-1)).toContain("how do we do this?\n\n[The owner added a video");
    expect(command.filter((part) => part.includes("chat-media") && part.startsWith("Read("))).toEqual([expect.stringContaining(`${VIDEO_ID}/**)`)]);
    expect(existsSync(folder)).toBe(true);
  });

  it("sends nothing when what was added is gone", async () => {
    const hub = await actionHub();
    const reply = await hub.call("POST", "/api/hall/private-send", { agent: "carmina", text: "look at this", attached: VIDEO_ID });
    expect(reply.body).toEqual({ sent: false, reason: "That one isn't on the Mac anymore. Take it off and add it again." });
    expect(hub.chatLaunch).not.toHaveBeenCalled();
  });
});
