import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houseListOf } from "../../lib/hub/street-file";
import { crewOf } from "../../scripts/hub/crew";
import {
  HALL_PICTURE_BYTES_AT_MOST,
  addHallIdea,
  hallArgsFor,
  hallFolderOf,
  hallNameOf,
  hallNowOf,
  hallRoleOf,
  hallRosterOf,
  hallVoiceOf,
  keepHallTopic,
  newHallTopic,
  openHallTopic,
  roomTurnsOf,
  sendToHall,
  stopHall,
  writeCurrentNote,
} from "../../scripts/hub/hall";
import { createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import { PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE, PICTURES_TOO_BIG_TOGETHER_WORDS, sessionFileOf, type ChatDesk, type ChatToLaunch } from "../../scripts/hub/talk-to-house";
import { writeInventedCrew } from "./crew-fixture";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";

const AT = "2026-12-13T10:00:00.000Z";
const temporaryFolders: string[] = [];
const servers: Server[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-hall-"));
  temporaryFolders.push(folder);
  return folder;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function inventedCrew() {
  const claudeHome = join(temporaryFolder(), "claude-home");
  writeInventedCrew(claudeHome);
  return crewOf(claudeHome);
}

type Hall = {
  desk: ChatDesk;
  hubFolder: string;
  launched: ChatToLaunch[];
  /** The hub folder and a counting id maker, so ids are known ahead. */
  options: { hubFolder: string; makeId: () => string };
  /** Saves a session for the topic as Claude Code would: the owner's words, then the room's reply. */
  saveSession(sessionId: string, said: readonly [string, string][]): void;
};

/** An invented hub whose launcher only writes down what it was handed; the test's own process stands in as the running reply. */
function inventedHall(): Hall {
  const root = temporaryFolder();
  const claudeHome = join(root, "claude-home");
  const hubFolder = join(root, "agent-hub");
  mkdirSync(hubFolder, { recursive: true });
  writeInventedCrew(claudeHome);
  const launched: ChatToLaunch[] = [];
  let made = 0;
  const makeId = () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;
  const desk: ChatDesk = {
    street: [],
    houses: [],
    chatsFolder: join(root, "data", "chats"),
    claudeHome,
    environment: { HOME: root, HUB_PROJECTS_FOLDERS: join(root, "Projects") },
    launch: (chat) => (launched.push(chat), process.pid),
    now: new Date(AT),
    notifier: null,
  };
  return {
    desk,
    hubFolder,
    launched,
    options: { hubFolder, makeId },
    saveSession(sessionId, said) {
      const file = sessionFileOf(claudeHome, hubFolder, sessionId);
      mkdirSync(dirname(file), { recursive: true });
      const lines = said.flatMap(([owner, room]) => [
        { type: "user", timestamp: AT, message: { role: "user", content: owner } },
        { type: "assistant", timestamp: AT, message: { role: "assistant", content: [{ type: "text", text: room }] } },
      ]);
      writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
    },
  };
}

function endReply(chat: ChatToLaunch): void {
  writeFileSync(chat.doneFile, JSON.stringify({ runId: chat.runId, exitCode: 0 }));
}

function streamText(chat: ChatToLaunch, text: string): void {
  writeFileSync(chat.streamFile, JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } }) + "\n");
}

describe("the room's reply, split into the crew's bubbles", () => {
  const crew = inventedCrew();

  it("makes each @line its own turn, by file name or hall name, with the bubble's name", () => {
    expect(roomTurnsOf("@maya: Sources say yes.\n@big-bro: Put it on Friday.\n**@C:** I'd test the edges.", crew, AT)).toEqual([
      { who: "agent", agent: "maya", name: "Maya", text: "Sources say yes.", at: AT },
      { who: "agent", agent: "big-bro", name: "Big Bro", text: "Put it on Friday.", at: AT },
      { who: "agent", agent: "carmina", name: "C", text: "I'd test the edges.", at: AT },
    ]);
  });

  it("folds stray text into the speaker before it, or the first speaker when it comes first", () => {
    expect(roomTurnsOf("Okay so.\n@jig: Who pays for it?\nAnd when?\n\n- @sora: Make it pink.", crew, AT)).toEqual([
      { who: "agent", agent: "jig", name: "Jig", text: "Okay so.\nWho pays for it?\nAnd when?", at: AT },
      { who: "agent", agent: "sora", name: "Sora", text: "Make it pink.", at: AT },
    ]);
  });

  it("turns LANDED into a landed turn", () => {
    expect(roomTurnsOf("@hexx: Build the small one.\nLANDED: Start with the small one this week.", crew, AT)).toEqual([
      { who: "agent", agent: "hexx", name: "Hexx", text: "Build the small one.", at: AT },
      { who: "landed", text: "Start with the small one this week.", at: AT },
    ]);
  });

  it("turns NOTED into a saved-note turn", () => {
    expect(roomTurnsOf("@neo: Got it.\nNOTED: Next quick project: a study app.", crew, AT)).toEqual([
      { who: "agent", agent: "neo", name: "Neo", text: "Got it.", at: AT },
      { who: "noted", text: "Next quick project: a study app.", at: AT },
    ]);
  });

  it("never shows a name the crew doesn't have: its words go to the nearest real speaker", () => {
    expect(roomTurnsOf("@neo: Here's the idea.\n@ghost: Boo, I'm new.\nNote: plain words stay whole.", crew, AT)).toEqual([
      { who: "agent", agent: "neo", name: "Neo", text: "Here's the idea.\nBoo, I'm new.\nNote: plain words stay whole.", at: AT },
    ]);
    expect(roomTurnsOf("@ghost: First!\n@mello: PASS.", crew, AT)).toEqual([{ who: "agent", agent: "mello", name: "Mello", text: "First!\nPASS.", at: AT }]);
    expect(roomTurnsOf("Nobody signed this.", crew, AT)).toEqual([{ who: "agent", agent: "hexx", name: "Hexx", text: "Nobody signed this.", at: AT }]);
  });
});

describe("the hall's roster", () => {
  it("reads every agent file: the file's name, a title-cased name with C and Big Bro, and the description's first sentence as the role", () => {
    const roster = hallRosterOf(inventedHall().desk.claudeHome);
    expect(roster.map((member) => member.agent)).toEqual(["benjamin", "big-bro", "carmina", "hexx", "jig", "mars", "maya", "mello", "neo", "sora"]);
    expect(roster.find((member) => member.agent === "carmina")).toEqual({ agent: "carmina", name: "C", role: "Tester" });
    expect(roster.find((member) => member.agent === "big-bro")).toEqual({ agent: "big-bro", name: "Big Bro", role: "Chief of Staff" });
    expect(hallNameOf("some-new-agent")).toBe("Some New Agent");
    expect(hallRoleOf("Plain words only. Then more.")).toBe("Plain words only");
  });

  it("is empty with no agents folder", () => {
    expect(hallRosterOf(join(temporaryFolder(), "nowhere"))).toEqual([]);
  });
});

describe("the room's claude run", () => {
  it("is the main thread, read-only, with no MCP, the projects folder added, and the message after \"--\"", () => {
    const first = hallArgsFor("-rf all", "00000000-0000-4000-8000-000000000001", true, "voice", ["/p/Projects"]);
    expect(first.slice(0, 2)).toEqual(["claude", "-p"]);
    expect(first).not.toContain("--agent");
    expect(first).not.toContain("--mcp-config");
    expect(first).not.toContain("--permission-prompt-tool");
    expect(first).toContain("--strict-mcp-config");
    const after = (flag: string) => first[first.indexOf(flag) + 1];
    expect(after("--permission-mode")).toBe("manual");
    expect(after("--add-dir")).toBe("/p/Projects");
    expect(after("--append-system-prompt")).toBe("voice");
    expect(after("--session-id")).toBe("00000000-0000-4000-8000-000000000001");
    expect(first.slice(first.indexOf("--allowedTools") + 1, first.indexOf("--disallowedTools"))).toEqual(["Read", "Grep", "Glob", "WebSearch", "WebFetch"]);
    expect(first.slice(first.indexOf("--disallowedTools") + 1, first.indexOf("--"))).toEqual(["Bash", "Edit", "Write", "NotebookEdit"]);
    expect(first.slice(-2)).toEqual(["--", "-rf all"]);
    expect(first.filter((word) => /bypass|dontAsk|^auto$|dangerously|acceptEdits/i.test(word))).toEqual([]);
    const later = hallArgsFor("hi", "00000000-0000-4000-8000-000000000001", false, "voice", []);
    expect(later).not.toContain("--session-id");
    expect(later).not.toContain("--add-dir");
    expect(later[later.indexOf("--resume") + 1]).toBe("00000000-0000-4000-8000-000000000001");
  });

  it("tells the room who's in it and how to talk", () => {
    const voice = hallVoiceOf(inventedCrew());
    expect(voice).toContain("@carmina: C, Tester.");
    expect(voice).toContain("@big-bro: Big Bro, Chief of Staff.");
    expect(voice).toMatch(/ONLY in lines of the form `@<agent file name>: <words>`/);
    expect(voice).toMatch(/LANDED: /);
    expect(voice).toMatch(/Never claim to have done work/);
    expect(voice).toMatch(/Never tell the owner to go to another chat/);
  });

  it("leads with one answer in the hall and keeps a call to one short line", () => {
    const typed = hallVoiceOf(inventedCrew());
    expect(typed).toMatch(/The first line is the lead answer/);
    expect(typed).toMatch(/at most two other members add one short line/);
    expect(typed).not.toMatch(/Two to four members speak/);
    const spoken = hallVoiceOf(inventedCrew(), true);
    expect(spoken).toMatch(/one line of the form/);
    expect(spoken).toMatch(/One or two short sentences/);
    expect(spoken).not.toMatch(/Two to four members|two rounds|LANDED: /);
    expect(spoken).toMatch(/Never say who you are, your name or your role/);
    expect(spoken).toMatch(/No "\.\.\." or dashes/);
  });

  it("starts one reply per message in the hub's folder, in the topic's session, then resumes it", () => {
    const hall = inventedHall();
    expect(sendToHall(hall.desk, "  should I learn Rust?  ", hall.options)).toEqual({ sent: true });
    const [chat] = hall.launched;
    expect(chat.folder).toBe(hall.hubFolder);
    expect(chat.command[chat.command.indexOf("--session-id") + 1]).toBe("00000000-0000-4000-8000-000000000001");
    expect(chat.command[chat.command.indexOf("--add-dir") + 1]).toBe(join(dirname(hall.desk.chatsFolder), "..", "Projects"));
    expect(chat.command.slice(-1)).toEqual(["should I learn Rust?"]);
    expect(chat.environment.HUB_PROJECTS_FOLDERS).toBeUndefined();
    expect(chat.notice?.slice(-3)).toEqual([hall.desk.chatsFolder, hall.desk.claudeHome, hall.hubFolder]);
    expect(dirname(chat.streamFile)).toBe(hallFolderOf(hall.desk.chatsFolder));

    endReply(chat);
    hall.saveSession("00000000-0000-4000-8000-000000000001", [["should I learn Rust?", "@maya: Yes."]]);
    expect(sendToHall(hall.desk, "ok", hall.options)).toEqual({ sent: true });
    expect(hall.launched[1].command[hall.launched[1].command.indexOf("--resume") + 1]).toBe("00000000-0000-4000-8000-000000000001");
  });
});

describe("the hall's topics and turns", () => {
  it("refuses a send while a reply is running, and Stop marks a gone reply ended", () => {
    const hall = inventedHall();
    expect(sendToHall(hall.desk, "hi", hall.options)).toEqual({ sent: true });
    expect(sendToHall(hall.desk, "again", hall.options)).toEqual({ sent: false, reason: "The room is still talking. Wait for it, or press Stop." });
    expect(hall.launched).toHaveLength(1);
    expect(newHallTopic(hall.desk, hall.options)).toMatchObject({ switched: false });
    expect(sendToHall(hall.desk, "   ", hall.options)).toMatchObject({ sent: false });

    endReply(hall.launched[0]);
    expect(stopHall(hall.desk)).toEqual({ stopped: false });
    expect(sendToHall(hall.desk, "again", hall.options)).toEqual({ sent: true });
  });

  it("shows the speaker lines finished so far while the reply streams, then the session's own", () => {
    const hall = inventedHall();
    sendToHall(hall.desk, "what should I build next?", hall.options);
    const [chat] = hall.launched;
    streamText(chat, "@maya: People want this.\n@jig: Who pa");
    const streaming = hallNowOf(hall.desk, hall.options);
    expect(streaming.answering).toBe(true);
    expect(streaming.topic.title).toBe("what should I build next?");
    expect(streaming.turns).toEqual([
      { who: "you", text: "what should I build next?", at: AT },
      { who: "agent", agent: "maya", name: "Maya", text: "People want this.", at: AT },
    ]);

    endReply(chat);
    hall.saveSession("00000000-0000-4000-8000-000000000001", [["what should I build next?", "@maya: People want this.\n@jig: Who pays?\nLANDED: Ask three people first."]]);
    const done = hallNowOf(hall.desk, hall.options);
    expect(done.answering).toBe(false);
    expect(done.turns.map((turn) => turn.who)).toEqual(["you", "agent", "agent", "landed"]);
    expect(done.roster).toHaveLength(10);
    const current = readFileSync(join(hallFolderOf(hall.desk.chatsFolder), "current.md"), "utf8");
    expect(current).toContain("# what should I build next?");
    expect(current).toContain("**Jig (Skeptic):** Who pays?");
    expect(current).toContain("**Landed on:** Ask three people first.");
  });

  it("saves the room's NOTED lines to the hall's notes once each", () => {
    const hall = inventedHall();
    sendToHall(hall.desk, "note that down", hall.options);
    endReply(hall.launched[0]);
    hall.saveSession("00000000-0000-4000-8000-000000000001", [["note that down", "@neo: On it.\nNOTED: Daily five minutes of study."]]);
    hallNowOf(hall.desk, hall.options);
    hallNowOf(hall.desk, hall.options);
    const notes = readFileSync(join(hallFolderOf(hall.desk.chatsFolder), "notes.md"), "utf8");
    expect(notes.match(/Daily five minutes of study\./g)).toHaveLength(1);
    expect(notes).toContain("# Hall notes");
  });

  it("cuts a topic's title to about 40 letters, starts new topics, and reopens old ones", () => {
    const hall = inventedHall();
    const first = hallNowOf(hall.desk, hall.options);
    expect(first.topic.title).toBe("New topic");
    sendToHall(hall.desk, "a very long first message that goes on and on about many things", hall.options);
    endReply(hall.launched[0]);
    const opened = newHallTopic(hall.desk, hall.options);
    if (!opened.switched) throw new Error(opened.reason);
    expect(opened.now.topic.id).not.toBe(first.topic.id);
    expect(opened.now.turns).toEqual([]);
    const old = opened.now.topics.find((topic) => topic.id === first.topic.id);
    expect(old?.title.length).toBeLessThanOrEqual(40);
    expect(old?.title).toMatch(/^a very long first message.*…$/);
    // A topic nobody has spoken in is reused, not piled up.
    const again = newHallTopic(hall.desk, hall.options);
    expect(again.switched && again.now.topic.id).toBe(opened.now.topic.id);

    const back = openHallTopic(hall.desk, first.topic.id, hall.options);
    expect(back.switched && back.now.topic.id).toBe(first.topic.id);
    expect(openHallTopic(hall.desk, "nope", hall.options)).toEqual({ switched: false, reason: "That topic isn't in the hall." });
  });

  it("keeps a topic as a readable note, marks it kept, and rewrites the same note when kept again", () => {
    const hall = inventedHall();
    expect(keepHallTopic(hall.desk, hall.options)).toMatchObject({ kept: false });
    sendToHall(hall.desk, "Rust or Go?", hall.options);
    endReply(hall.launched[0]);
    hall.saveSession("00000000-0000-4000-8000-000000000001", [["Rust or Go?", "@neo: Go first, it's smaller.\nLANDED: Go first."]]);
    const kept = keepHallTopic(hall.desk, hall.options);
    expect(kept).toEqual({ kept: true, file: expect.stringMatching(/data\/hall\/kept\/2026-12-13-rust-or-go\.md$/) });
    if (!kept.kept) return;
    const note = readFileSync(resolve(hall.hubFolder, kept.file), "utf8");
    expect(note).toContain("**You:** Rust or Go?");
    expect(note).toContain("**Neo (Sensei):** Go first, it's smaller.");
    expect(note).toContain("**Landed on:** Go first.");
    expect(hallNowOf(hall.desk, hall.options).topics[0]).toMatchObject({ title: "Rust or Go?", kept: true });
    expect(keepHallTopic(hall.desk, hall.options)).toEqual(kept);
  });

  it("adds dated ideas to the ideas list", () => {
    const hall = inventedHall();
    expect(addHallIdea(hall.desk, "a plant\nwatering app")).toEqual({ added: true });
    expect(addHallIdea(hall.desk, "a recipe swapper")).toEqual({ added: true });
    expect(addHallIdea(hall.desk, "  ")).toMatchObject({ added: false });
    expect(readFileSync(join(hallFolderOf(hall.desk.chatsFolder), "ideas.md"), "utf8")).toBe("# Ideas from the hall\n\n- 2026-12-13: a plant watering app\n- 2026-12-13: a recipe swapper\n");
  });

  it("writes current.md when a reply ends, from the carrier's end command", () => {
    const hall = inventedHall();
    sendToHall(hall.desk, "hey", hall.options);
    endReply(hall.launched[0]);
    hall.saveSession("00000000-0000-4000-8000-000000000001", [["hey", "@sora: Hey hey."]]);
    writeCurrentNote(hall.desk, hall.options);
    expect(readFileSync(join(hallFolderOf(hall.desk.chatsFolder), "current.md"), "utf8")).toContain("**Sora (Designer):** Hey hey.");
  });
});

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

type Reply = { status: number; body: any; cookie: string };

async function hallHub() {
  const hub = writeFakeHub(temporaryFolder(), join(import.meta.dirname, "fake-claude.mjs"));
  const hubFolder = join(hub.root, "agent-hub");
  mkdirSync(hubFolder);
  const launched: ChatToLaunch[] = [];
  const opened: string[] = [];
  let made = 0;
  const deskNow = (): ChatDesk => {
    const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
    return {
      street,
      houses: houseListOf(street),
      chatsFolder: join(hub.root, "data", "chats"),
      claudeHome: hub.environment.CLAUDE_CONFIG_DIR,
      environment: hub.environment,
      launch: (chat) => (launched.push(chat), process.pid),
      now: new Date(AT),
      notifier: null,
    };
  };
  const port = await freePort();
  const tokenFile = join(hub.root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const files = { phone: join(hub.root, "phone"), widget: join(hub.root, "widget"), village: join(hub.root, "village") };
  const hall = { hubFolder, makeId: () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`, openTerminal: (file: string) => opened.push(file) };
  const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow, files, hall });
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  let cookie = "";

  function call(method: string, path: string, body?: unknown): Promise<Reply> {
    return new Promise((done, fail) => {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      const asked = httpRequest(
        { host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...(method === "POST" && { origin: `http://127.0.0.1:${port}` }), ...(cookie && { cookie }), ...(sent && { "content-type": "application/json" }) } },
        (response) => {
          const parts: Buffer[] = [];
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", () => done({ status: response.statusCode ?? 0, body: JSON.parse(Buffer.concat(parts).toString("utf8")), cookie: String(response.headers["set-cookie"]?.[0] ?? "").split(";")[0] }));
        },
      );
      asked.on("error", fail);
      asked.end(sent);
    });
  }

  cookie = (await call("POST", "/api/pair", { token })).cookie;
  expect(cookie).not.toBe("");
  return { root: hub.root, hubFolder, chatsFolder: join(hub.root, "data", "chats"), claudeHome: hub.environment.CLAUDE_CONFIG_DIR, launched, opened, call };
}

describe("the hall's routes on the phone hub", () => {
  it("keeps the hall behind the pairing cookie", async () => {
    const hub = writeFakeHub(temporaryFolder(), join(import.meta.dirname, "fake-claude.mjs"));
    const port = await freePort();
    const tokenFile = join(hub.root, "data", "phone-token");
    tokenOrNew(tokenFile);
    const deskNow = (): ChatDesk => ({ street: [], houses: [], chatsFolder: join(hub.root, "data", "chats"), claudeHome: hub.environment.CLAUDE_CONFIG_DIR, environment: hub.environment, launch: () => process.pid, now: new Date(AT), notifier: null });
    const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow, files: { phone: hub.root, widget: hub.root, village: hub.root } });
    servers.push(server);
    await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
    const status = await new Promise<number>((done) => httpRequest({ host: "127.0.0.1", port, path: "/api/hall", headers: { host: `127.0.0.1:${port}` } }, (response) => (response.resume(), done(response.statusCode ?? 0))).end());
    expect(status).toBe(401);
  });

  it("takes a picture with a message, hands the crew its path and shows it on the owner's turn", async () => {
    const hub = await hallHub();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString("base64");
    expect((await hub.call("POST", "/api/hall/attach", { text: "rate this profile", image: Buffer.from("not a picture!").toString("base64") })).body).toEqual({ sent: false, reason: "Only a PNG or JPG picture can be sent." });
    expect((await hub.call("POST", "/api/hall/attach", { text: "rate this profile", image: png })).body).toEqual({ sent: true });
    const message = hub.launched[0].command.at(-1) ?? "";
    expect(message).toMatch(/^rate this profile\n\n\[The owner sent a screenshot: \/.*\/hall\/pictures\/[0-9a-f-]{36}\.png\. Look at it with the Read tool before you answer\.\]$/);
    const [you] = (await hub.call("GET", "/api/hall")).body.turns;
    expect(you).toMatchObject({ who: "you", text: "rate this profile", picture: expect.stringMatching(/^[0-9a-f-]{36}\.png$/) });
    expect((await hub.call("POST", "/api/hall/picture", { file: you.picture })).body).toEqual({ picture: `data:image/png;base64,${png}` });
    expect((await hub.call("POST", "/api/hall/picture", { file: "../state.json" })).body).toEqual({ picture: null });
  });

  it("takes any number of pictures with one message, keeps their order, and refuses too many bytes together", async () => {
    const hub = await hallHub();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString("base64");
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 5, 6, 7, 8]).toString("base64");
    const nearlyFull = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(HALL_PICTURE_BYTES_AT_MOST - 3)]).toString("base64");
    const tooMuch = [...Array.from({ length: PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE / HALL_PICTURE_BYTES_AT_MOST }, () => nearlyFull), png];
    const refused = await hub.call("POST", "/api/hall/attach", { text: "too much", images: tooMuch });
    expect(refused.status).toBe(413);
    expect(refused.body).toEqual({ sent: false, reason: PICTURES_TOO_BIG_TOGETHER_WORDS });
    expect((await hub.call("POST", "/api/hall/attach", { text: "", images: [] })).status).toBe(400);
    expect((await hub.call("POST", "/api/hall/attach", { text: "", images: [png, jpg, png, jpg, png, jpg] })).body).toEqual({ sent: true });
    const message = hub.launched[0].command.at(-1) ?? "";
    expect(message.split("\n\n").map((note) => /\.(png|jpg)\. Look at it/.exec(note)?.[1])).toEqual(["png", "jpg", "png", "jpg", "png", "jpg"]);
    const [asked] = (await hub.call("GET", "/api/hall")).body.turns;
    expect(asked.pictures).toHaveLength(6);
    expect(asked.pictures.slice(0, 2)).toEqual([expect.stringMatching(/\.png$/), expect.stringMatching(/\.jpg$/)]);
    expect(asked.picture).toBe(asked.pictures[0]);

    const [chat] = hub.launched;
    writeFileSync(chat.doneFile, JSON.stringify({ runId: chat.runId, exitCode: 0 }));
    const topicId = (await hub.call("GET", "/api/hall")).body.topic.id;
    const sessionFile = sessionFileOf(hub.claudeHome, hub.hubFolder, topicId);
    mkdirSync(dirname(sessionFile), { recursive: true });
    writeFileSync(sessionFile, [{ type: "user", timestamp: AT, message: { content: `look\n\n${message}` } }].map((line) => JSON.stringify(line)).join("\n"));
    const [kept] = (await hub.call("GET", "/api/hall")).body.turns;
    expect(kept).toMatchObject({ who: "you", text: "look", pictures: asked.pictures });
  });

  it("reads, sends, refuses while talking, stops, keeps, adds ideas, opens the full view and switches topics", async () => {
    const hub = await hallHub();
    const read = await hub.call("GET", "/api/hall");
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ topic: { title: "New topic" }, turns: [], answering: false });
    expect(read.body.roster).toContainEqual({ agent: "big-bro", name: "Big Bro", role: "Chief of Staff" });
    expect(read.body.topics).toEqual([{ id: read.body.topic.id, title: "New topic", startedAt: AT, kept: false }]);

    expect((await hub.call("POST", "/api/hall/full-view")).body).toEqual({ sent: false, reason: "Say something in the hall first." });
    expect((await hub.call("POST", "/api/hall/send", { text: "hi crew" })).body).toEqual({ sent: true });
    expect((await hub.call("POST", "/api/hall/send", { text: "again" })).body).toMatchObject({ sent: false });
    expect((await hub.call("GET", "/api/hall")).body.answering).toBe(true);
    expect((await hub.call("POST", "/api/hall/new")).status).toBe(409);
    expect((await hub.call("POST", "/api/hall/send", { message: "wrong key" })).status).toBe(400);

    const [chat] = hub.launched;
    writeFileSync(chat.doneFile, JSON.stringify({ runId: chat.runId, exitCode: 0 }));
    expect((await hub.call("POST", "/api/hall/stop")).body).toEqual({ stopped: false });
    const sessionFile = sessionFileOf(hub.claudeHome, hub.hubFolder, read.body.topic.id);
    mkdirSync(dirname(sessionFile), { recursive: true });
    writeFileSync(
      sessionFile,
      [
        { type: "user", timestamp: AT, message: { content: "hello" } },
        { type: "assistant", timestamp: AT, message: { content: [{ type: "text", text: "No response requested." }] } },
        { type: "user", timestamp: AT, message: { content: "hi crew" } },
        { type: "assistant", timestamp: AT, message: { content: [{ type: "text", text: "@hexx: Yo.\n@mars: Hey!" }] } },
      ]
        .map((line) => JSON.stringify(line))
        .join("\n"),
    );
    expect((await hub.call("GET", "/api/hall")).body.turns).toEqual([
      { who: "you", text: "hello", at: AT },
      { who: "you", text: "hi crew", at: AT },
      { who: "agent", agent: "hexx", name: "Hexx", text: "Yo.", at: AT },
      { who: "agent", agent: "mars", name: "Mars", text: "Hey!", at: AT },
    ]);

    const kept = await hub.call("POST", "/api/hall/keep");
    expect(kept.body).toEqual({ kept: true, file: expect.stringMatching(/kept\/2026-12-13-hi-crew\.md$/) });
    expect(existsSync(resolve(hub.hubFolder, kept.body.file))).toBe(true);
    expect((await hub.call("POST", "/api/hall/idea", { text: "a hall for the hall" })).body).toEqual({ added: true });
    expect(readFileSync(join(hub.root, "data", "hall", "ideas.md"), "utf8")).toContain("- 2026-12-13: a hall for the hall");

    expect((await hub.call("POST", "/api/hall/full-view")).body).toEqual({ sent: true });
    expect(readFileSync(hub.opened[0], "utf8")).toBe(`#!/bin/sh\ncd '${hub.hubFolder}' || exit 1\nexec claude --resume ${read.body.topic.id}\n`);

    const fresh = await hub.call("POST", "/api/hall/new");
    expect(fresh.status).toBe(200);
    expect(fresh.body.topic.id).not.toBe(read.body.topic.id);
    expect(fresh.body.topics.map((topic: { title: string }) => topic.title)).toEqual(["New topic", "hi crew"]);
    const back = await hub.call("POST", "/api/hall/open", { id: read.body.topic.id });
    expect(back.body.topic).toEqual({ id: read.body.topic.id, title: "hi crew", startedAt: AT });
    expect(back.body.turns).toHaveLength(4);
    expect((await hub.call("POST", "/api/hall/open", { id: "nope" })).status).toBe(409);
    expect((await hub.call("POST", "/api/hall/dance")).status).toBe(404);
  });
});

describe("the crew's share of the 5-hour window (step 68)", () => {
  const windowUsed = (hall: ReturnType<typeof inventedHall>, utilization: number, status = "allowed") => {
    mkdirSync(join(dirname(hall.desk.chatsFolder), "hall"), { recursive: true });
    const resetsAt = new Date(AT).getTime() / 1000 + 3600;
    const used = { type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization, resetsAt, status } } } };
    writeFileSync(join(dirname(hall.desk.chatsFolder), "hall", "reply.stream.jsonl"), JSON.stringify(used) + "\n");
  };

  it("answers Keani past the crew's share: talking in the hall is the use the share saves room for", () => {
    const hall = inventedHall();
    windowUsed(hall, 0.61);
    expect(sendToHall(hall.desk, "anything new?", hall.options)).toEqual({ sent: true });
    expect(hall.launched).toHaveLength(1);
  });

  it("starts no hall reply once the whole window is used, and says when it picks back up", () => {
    const hall = inventedHall();
    windowUsed(hall, 0.9, "rejected");
    expect(sendToHall(hall.desk, "anything new?", hall.options)).toMatchObject({ sent: false, reason: expect.stringMatching(/^This 5-hour window is used up\. It picks back up at/) });
    expect(hall.launched).toEqual([]);
  });
});
