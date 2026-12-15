import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houseListOf } from "../../lib/hub/street-file";
import { createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import type { ChatDesk, ChatToLaunch } from "../../scripts/hub/talk-to-house";
import { cleanHeard, cosine, ENROLL_PHRASES, ownerScoreFor, piecesOf, pluralLexiconOf, sayableOf, FILLERS, speedOf, spokenTextOf, trimmedOf, VoiceNotReady, voiceOf, wavOf, type VoiceEngine } from "../../scripts/hub/voice";
import { writeInventedCrew } from "./crew-fixture";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";

const AT = "2026-12-13T10:00:00.000Z";
const MODEL_FILES = [
  "kokoro-multi-lang-v1_0/model.onnx",
  "kokoro-multi-lang-v1_0/voices.bin",
  "sherpa-onnx-whisper-base.en/base.en-encoder.int8.onnx",
  "sherpa-onnx-whisper-base.en/base.en-decoder.int8.onnx",
  "speaker.onnx",
];
const temporaryFolders: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-voice-"));
  temporaryFolders.push(folder);
  return folder;
}

/** PCM the phone would send: `seconds` of 16 kHz 16-bit audio whose first sample says which fake voice is speaking. */
function speech(seconds: number, speaker: number): Buffer {
  const pcm = Buffer.alloc(Math.round(seconds * 16_000) * 2);
  pcm.writeInt16LE(speaker * 1000, 0);
  return pcm;
}

/** A fake engine: the first sample picks the voiceprint (speaker 1 and 2 point different ways), the words are set per test. */
function fakeEngine(words: { next: string }, spoke: { text: string; sid: number; speed: number }[]): VoiceEngine {
  return {
    async speak(text, sid, speed) {
      spoke.push({ text, sid, speed });
      return { samples: new Float32Array([0, 0.5, -0.5]), sampleRate: 24_000 };
    },
    async transcribe() {
      return words.next;
    },
    knows: (word) => !["hexx", "dropshipping", "github", "api", "ayooo"].includes(word),
    voiceprint(samples) {
      const speaker = Math.round(samples[0] * 32.768);
      return speaker === 1 ? new Float32Array([1, 0, 0]) : new Float32Array([0, 1, 0]);
    },
  };
}

function inventedRoom({ withModels = true } = {}) {
  const root = temporaryFolder();
  const claudeHome = join(root, "claude-home");
  const hubFolder = join(root, "agent-hub");
  mkdirSync(hubFolder, { recursive: true });
  writeInventedCrew(claudeHome);
  if (withModels) for (const file of MODEL_FILES) (mkdirSync(dirname(join(hubFolder, "data", "voice-models", file)), { recursive: true }), writeFileSync(join(hubFolder, "data", "voice-models", file), ""));
  const launched: ChatToLaunch[] = [];
  let made = 0;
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
  const words = { next: "let's build the store" };
  const spoke: { text: string; sid: number; speed: number }[] = [];
  const cloned: { text: string; clip: string; exaggeration: number }[] = [];
  const cloner = { broken: false };
  let loads = 0;
  const voice = voiceOf({
    voiceFolder: hubFolder,
    hubFolder,
    makeId: () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`,
    loadEngine: () => ((loads += 1), fakeEngine(words, spoke)),
    loadCloner: () => ({
      async speak(text, clipFile, style) {
        if (cloner.broken) throw new Error("no voice");
        cloned.push({ text, clip: clipFile.split("/").pop() ?? "", exaggeration: style.exaggeration });
        return { samples: new Float32Array([0, 0.25, -0.25]), sampleRate: 24_000 };
      },
      stop() {},
    }),
    random: () => 0.3,
  });
  return { desk, hubFolder, launched, voice, words, spoke, cloned, cloner, loads: () => loads };
}

describe("voice in the hall", () => {
  it("says what's missing until the models are on the Mac", async () => {
    const room = inventedRoom({ withModels: false });
    expect(room.voice.status(room.desk)).toMatchObject({ ready: false, missing: "The voice models aren't on the Mac yet.", enrolled: 0, needed: 3, phrases: ENROLL_PHRASES });
    await expect(room.voice.say("maya", "hi")).rejects.toBeInstanceOf(VoiceNotReady);
    expect(room.loads()).toBe(0);
  });

  it("gives every crew member a starting voice, and keeps a pick", () => {
    const room = inventedRoom();
    const status = room.voice.status(room.desk);
    expect(status.ready).toBe(true);
    expect(status.voices).toMatchObject({ maya: "af_heart", mars: "bf_emma", "big-bro": "am_onyx", neo: "bm_george" });
    expect(Object.keys(status.voices)).toHaveLength(10);
    expect(new Set(Object.values(status.voices)).size).toBe(10);
    expect(room.voice.pick(room.desk, "maya", "af_nicole")?.voices.maya).toBe("af_nicole");
    expect(room.voice.status(room.desk).voices.maya).toBe("af_nicole");
    expect(room.voice.pick(room.desk, "nobody", "af_nicole")).toBeNull();
    expect(room.voice.pick(room.desk, "maya", "not-a-voice")).toBeNull();
  });

  it("remakes an own-voice line whisper hears with its ending said again, keeping the closest take", async () => {
    const room = inventedRoom();
    const models = join(room.hubFolder, "data", "voice-models");
    mkdirSync(join(models, "chatterbox-env", "bin"), { recursive: true });
    writeFileSync(join(models, "chatterbox-env", "bin", "python"), "");
    mkdirSync(join(models, "owner"), { recursive: true });
    writeFileSync(join(models, "owner", "boss-full.wav"), "");
    room.voice.status(room.desk);
    room.words.next = "Two emails matter.";
    await room.voice.say("big-bro", "Two emails matter.");
    expect(room.cloned).toHaveLength(1);
    room.words.next = "The deck is ready. Is ready. Is ready.";
    await room.voice.say("big-bro", "The deck is ready.");
    expect(room.cloned).toHaveLength(4);
    expect(readFileSync(join(room.hubFolder, "data", "call-log.jsonl"), "utf8")).toContain('"kind":"line-repeated"');
  });

  it("talks in the owner's own voice once the cloner and the clips are on the Mac, Kokoro if a line fails", async () => {
    const room = inventedRoom();
    const models = join(room.hubFolder, "data", "voice-models");
    mkdirSync(join(models, "chatterbox-env", "bin"), { recursive: true });
    writeFileSync(join(models, "chatterbox-env", "bin", "python"), "");
    mkdirSync(join(models, "owner"), { recursive: true });
    for (const clip of ["boss", "actual", "questions"]) writeFileSync(join(models, "owner", `${clip}-full.wav`), "");
    const status = room.voice.status(room.desk);
    expect(status.voices).toMatchObject({ "big-bro": "you_boss", maya: "you_actual", neo: "bm_george" });
    expect(status.choices.slice(0, 3)).toEqual([{ id: "you_actual", label: "You: your real voice" }, { id: "you_boss", label: "You: boss" }, { id: "af_heart", label: expect.any(String) }]);
    await room.voice.say("big-bro", "**Two** emails matter.");
    expect(room.cloned).toEqual([{ text: "Two emails matter.", clip: "boss-full.wav", exaggeration: 0.3 }]);
    await room.voice.say("claude", "The build passed on the first try. You want me to run the tests too?");
    expect(room.cloned.slice(1).map(({ text, clip }) => `${clip} ${text}`)).toEqual(["actual-full.wav The build passed on the first try.", "questions-full.wav You want me to run the tests too?"]);
    await room.voice.say("big-bro", "Are you ready for the meeting?");
    expect(room.cloned.at(-1)?.clip).toBe("boss-full.wav");
    room.cloner.broken = true;
    await room.voice.say("maya", "Nobody built this yet.");
    expect(room.spoke).toEqual([expect.objectContaining({ text: "Nobody built this yet.", sid: 3 })]);
    expect(room.voice.pick(room.desk, "maya", "you_boss")?.voices.maya).toBe("you_boss");
    expect(room.voice.pick(room.desk, "maya", "you_french")).toBeNull();
  });

  it("speaks a reply in the agent's voice as a WAV, without the markdown, and loads the models once", async () => {
    const room = inventedRoom();
    room.voice.pick(room.desk, "jig", "bm_lewis");
    const wav = await room.voice.say("jig", "**Bold** move. See [the plan](https://x.y/z) 🚀");
    await room.voice.say("maya", "Second line.");
    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    expect(wav.subarray(8, 12).toString()).toBe("WAVE");
    expect(room.spoke[0]).toEqual({ text: "Bold move. See the plan", sid: 27, speed: 1.08 });
    expect(room.spoke[1]).toMatchObject({ sid: 3, speed: 1.08 });
    expect(room.loads()).toBe(1);
  });

  it("sends the owner's words to the hall when there's no voiceprint yet", async () => {
    const room = inventedRoom();
    expect(await room.voice.hear(room.desk, "talk", speech(2, 2))).toEqual({ heard: "let's build the store", owner: true, sent: true });
    expect(room.launched).toHaveLength(1);
  });

  it("on a call, tells the crew they're being heard out loud, so they talk short", async () => {
    const room = inventedRoom();
    const answer = await room.voice.hear(room.desk, "call", speech(2, 2));
    expect(answer).toMatchObject({ heard: "let's build the store", owner: true, sent: true, filler: { line: expect.any(String) } });
    expect(room.launched[0].command.join(" ")).toContain("live voice call");
    expect(room.launched[0].command.join(" ")).toContain("react to the first by name");
    expect(room.launched[0].command.join(" ")).toContain("usually one member answers");
    expect(room.launched[0].command).toContain("claude-sonnet-5-5");
    const talk = inventedRoom();
    await talk.voice.hear(talk.desk, "talk", speech(2, 2));
    expect(talk.launched[0].command.join(" ")).not.toContain("live voice call");
  });

  it("hears nothing in silence, too-short clips and Whisper's sound tags", async () => {
    const room = inventedRoom();
    expect(await room.voice.hear(room.desk, "talk", speech(0.2, 1))).toEqual({ heard: "", nothing: true });
    room.words.next = " [BLANK_AUDIO] ";
    expect(await room.voice.hear(room.desk, "talk", speech(2, 1))).toEqual({ heard: "", nothing: true });
    expect(room.launched).toHaveLength(0);
  });

  it("learns the owner's voice from three clips, and forgets it on ask", async () => {
    const room = inventedRoom();
    expect(await room.voice.hear(room.desk, "enroll", speech(1, 1))).toEqual({ reason: "That was too short. Read the whole line." });
    for (const n of [1, 2, 3]) expect(await room.voice.hear(room.desk, "enroll", speech(3, 1))).toEqual({ enrolled: n, needed: 3 });
    expect(room.voice.status(room.desk).enrolled).toBe(3);
    const saved = JSON.parse(readFileSync(join(room.hubFolder, "data", "voice.json"), "utf8"));
    expect(saved.prints).toHaveLength(3);
    expect(room.voice.forget()).toEqual({ enrolled: 0 });
    expect(room.voice.status(room.desk).enrolled).toBe(0);
  });

  it("roasts a stranger once with a few lines from different crew, sends nothing, and the watch round locks", async () => {
    const room = inventedRoom();
    for (let n = 0; n < 3; n++) await room.voice.hear(room.desk, "enroll", speech(3, 1));
    const answer = await room.voice.hear(room.desk, "talk", speech(2, 2));
    expect(answer).toMatchObject({ heard: "let's build the store", owner: false });
    const roast = "roast" in answer ? answer.roast : [];
    expect(roast.length).toBeGreaterThanOrEqual(3);
    expect(roast.length).toBeLessThanOrEqual(4);
    expect(new Set(roast.map((line) => line.agent)).size).toBe(roast.length);
    expect(roast.every((line) => line.name !== "" && line.line !== "")).toBe(true);
    expect(room.launched).toHaveLength(0);
    expect(await room.voice.hear(room.desk, "watch", speech(2, 2))).toEqual({ heard: "let's build the store", owner: false, lock: true });
    expect(await room.voice.hear(room.desk, "watch", speech(2, 1))).toEqual({ heard: "let's build the store", owner: true, sent: true });
    expect(room.launched).toHaveLength(1);
  });

  it("doesn't repeat the last roast's lines when it can help it", async () => {
    const room = inventedRoom();
    for (let n = 0; n < 3; n++) await room.voice.hear(room.desk, "enroll", speech(3, 1));
    const first = await room.voice.hear(room.desk, "talk", speech(2, 2));
    const second = await room.voice.hear(room.desk, "talk", speech(2, 2));
    const lines = (answer: typeof first) => ("roast" in answer ? answer.roast.slice(0, -1).map((line) => line.line) : []);
    expect(lines(second).some((line) => lines(first).includes(line))).toBe(false);
  });
});

describe("voice helpers", () => {
  it("cuts a line into pieces with a tone and a pause, so questions, hype and lists sound like it", () => {
    expect(piecesOf("Okay so... are you ready for this? Let's go! Red, blue, or green — it's your call. It costs 3.5 bucks.")).toEqual([
      { text: "Okay so... are you ready for this?", tone: "questions", pauseAfter: 0.25 },
      { text: "Let's go! Red, blue, or green.", tone: "options", pauseAfter: 0.35 },
      { text: "it's your call. It costs 3.5 bucks.", tone: null, pauseAfter: 0 },
    ]);
    expect(piecesOf("This finally works on the phone! Okay... now we wait.")).toEqual([
      { text: "This finally works on the phone!", tone: "hype", pauseAfter: 0.25 },
      { text: "Okay... now we wait.", tone: null, pauseAfter: 0 },
    ]);
    expect(piecesOf("The build passed. The tests passed too. Want me to ship it now?")).toEqual([
      { text: "The build passed. The tests passed too.", tone: null, pauseAfter: 0.25 },
      { text: "Want me to ship it now?", tone: "questions", pauseAfter: 0 },
    ]);
    expect(piecesOf("You spent how much on that? Bro.")).toEqual([{ text: "You spent how much on that? Bro.", tone: "questions", pauseAfter: 0 }]);
    expect(piecesOf("Either we ship it")).toEqual([{ text: "Either we ship it", tone: "options", pauseAfter: 0 }]);
  });

  it("cleans Whisper's tags and markdown for speaking", () => {
    expect(cleanHeard("(music) hey crew [BLANK_AUDIO]")).toBe("hey crew");
    expect(cleanHeard("Hello Hello Hello Hello Hello Hello")).toBe("Hello");
    expect(cleanHeard("I looked it up. I looked it up. I looked it up.")).toBe("I looked it up");
    expect(cleanHeard("that's very very good")).toBe("that's very very good");
    expect(spokenTextOf("# Plan\n- one `thing`\n```\ncode\n```\nhttps://a.b ok")).toBe("Plan one thing ok");
    expect(spokenTextOf("a. ".repeat(400)).length).toBeLessThanOrEqual(700);
  });

  it("respells words the voice would skip", () => {
    const knows = (word: string) => ["drop", "shipping", "git", "hub", "maya", "the"].includes(word);
    expect(sayableOf("Ayooo Hexx, what's the API for dropshipping on GitHub? Maya's fr", knows)).toBe("eye oh hex, what is the A P I for drop shipping on git hub? Maya for real");
  });

  it("sets the owner bar a little under how much the owner's own clips agree", () => {
    expect(ownerScoreFor([[1, 0]])).toBe(0.45);
    expect(ownerScoreFor([[1, 0], [1, 0], [1, 0]])).toBe(0.5);
    expect(ownerScoreFor([[1, 0], [-0.276, 0.961]])).toBeCloseTo(0.4, 2);
    expect(ownerScoreFor([[1, 0.2], [0.2, 1], [-1, 1]])).toBe(0.3);
  });

  it("keeps a line it already said, so a repeat comes back at once", async () => {
    const room = inventedRoom();
    const first = await room.voice.say("maya", "Hmm.");
    const count = room.spoke.length;
    expect(await room.voice.say("maya", "Hmm.")).toBe(first);
    expect(room.spoke).toHaveLength(count);
  });

  it("measures how alike two voiceprints are", () => {
    expect(cosine([1, 0], [1, 0])).toBe(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([0, 0], [1, 0])).toBe(0);
  });

  it("writes a 16-bit mono WAV header", () => {
    const wav = wavOf({ samples: new Float32Array(10), sampleRate: 24_000 });
    expect(wav.length).toBe(64);
    expect(wav.readUInt32LE(24)).toBe(24_000);
  });
});

describe("the voice routes on the phone hub", () => {
  it("serves status, picks, speech as WAV, hearing raw PCM, and says when voice isn't set up", async () => {
    const hub = writeFakeHub(temporaryFolder(), join(import.meta.dirname, "fake-claude.mjs"));
    const hubFolder = join(hub.root, "agent-hub");
    mkdirSync(hubFolder);
    for (const file of MODEL_FILES) (mkdirSync(dirname(join(hubFolder, "data", "voice-models", file)), { recursive: true }), writeFileSync(join(hubFolder, "data", "voice-models", file), ""));
    const launched: ChatToLaunch[] = [];
    const deskNow = (): ChatDesk => {
      const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
      return { street, houses: houseListOf(street), chatsFolder: join(hub.root, "data", "chats"), claudeHome: hub.environment.CLAUDE_CONFIG_DIR, environment: hub.environment, launch: (chat) => (launched.push(chat), process.pid), now: new Date(AT), notifier: null };
    };
    const spoke: { text: string; sid: number; speed: number }[] = [];
    const voice = voiceOf({ voiceFolder: hubFolder, hubFolder, loadEngine: () => fakeEngine({ next: "hey crew" }, spoke) });
    const port = await freePort();
    const tokenFile = join(hub.root, "data", "phone-token");
    const token = tokenOrNew(tokenFile);
    const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow, files: { phone: hub.root, widget: hub.root, village: hub.root }, hall: { hubFolder }, voice });
    servers.push(server);
    await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
    let cookie = "";
    const call = (method: string, path: string, body?: unknown, raw?: Buffer) =>
      new Promise<{ status: number; type: string; bytes: Buffer; cookie: string }>((done, fail) => {
        const sent = raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
        const asked = httpRequest(
          { host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...(method === "POST" && { origin: `http://127.0.0.1:${port}` }), ...(cookie && { cookie }), "content-type": raw ? "application/octet-stream" : "application/json" } },
          (response) => {
            const parts: Buffer[] = [];
            response.on("data", (part: Buffer) => parts.push(part));
            response.on("end", () => done({ status: response.statusCode ?? 0, type: String(response.headers["content-type"]), bytes: Buffer.concat(parts), cookie: String(response.headers["set-cookie"]?.[0] ?? "").split(";")[0] }));
          },
        );
        asked.on("error", fail);
        asked.end(sent);
      });
    const json = (reply: { bytes: Buffer }) => JSON.parse(reply.bytes.toString("utf8"));

    expect((await call("GET", "/api/hall/voice")).status).toBe(401);
    cookie = (await call("POST", "/api/pair", { token })).cookie;

    const status = await call("GET", "/api/hall/voice");
    expect(status.status).toBe(200);
    expect(json(status)).toMatchObject({ ready: true, needed: 3 });
    expect(json(await call("POST", "/api/hall/voice/pick", { agent: "maya", voice: "af_sky" })).voices.maya).toBe("af_sky");
    expect((await call("POST", "/api/hall/voice/pick", { agent: "maya", voice: "nope" })).status).toBe(400);

    const said = await call("POST", "/api/hall/voice/say", { agent: "maya", text: "hello" });
    expect(said.status).toBe(200);
    expect(said.type).toBe("audio/wav");
    expect(said.bytes.subarray(0, 4).toString()).toBe("RIFF");
    expect(spoke[0]).toMatchObject({ text: "hello", sid: 10 });

    const heard = await call("POST", "/api/hall/voice/hear/talk", undefined, speech(2, 1));
    expect(json(heard)).toEqual({ heard: "hey crew", owner: true, sent: true });
    expect(launched).toHaveLength(1);
    expect((await call("POST", "/api/hall/voice/hear/sing", undefined, speech(2, 1))).status).toBe(404);
    expect((await call("POST", "/api/hall/voice/hear/talk", undefined, Buffer.alloc(16_000 * 2 * 31))).status).toBe(413);
    expect(json(await call("POST", "/api/hall/voice/forget", {}))).toEqual({ enrolled: 0 });

    for (const file of MODEL_FILES) rmSync(join(hubFolder, "data", "voice-models", file));
    const notReady = await call("POST", "/api/hall/voice/say", { agent: "maya", text: "hello" });
    expect(notReady.status).toBe(503);
    expect(json(notReady)).toEqual({ reason: "Voice isn't set up on the Mac yet." });
  });
});

const REAL_MODELS = resolve(import.meta.dirname, "../../data/voice-models");

describe.skipIf(!existsSync(join(REAL_MODELS, "speaker.onnx")))("the real models on this Mac", () => {
  it("speaks a line with the real models", async () => {
    const room = inventedRoom();
    const voice = voiceOf({ voiceFolder: resolve(import.meta.dirname, "../.."), hubFolder: room.hubFolder });
    const wav = await voice.say("maya", "Let's build the store this week.");
    expect(wav.length).toBeGreaterThan(24_000);
  }, 60_000);
});

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}

describe("the call sounds like people talking", () => {
  it("adds the plurals the dictionary lacks, with the right ending sound", () => {
    const added = pluralLexiconOf("agent ˈ A ʤ ə n t\nquestion k w ˈ ɛ s ʧ ə n\nbox b ˈ ɑ k s\nparty p ˈ ɑ ɹ t i\nplan p l ˈ æ n\nplans p l ˈ æ n z\n");
    expect(added).toContain("agents ˈ A ʤ ə n t s");
    expect(added).toContain("questions k w ˈ ɛ s ʧ ə n z");
    expect(added).toContain("boxes b ˈ ɑ k s ᵻ z");
    expect(added).toContain("parties p ˈ ɑ ɹ t i z");
    expect(added.split("\n").filter((line) => line.startsWith("plans "))).toEqual([]);
  });

  it("holds the line with words the voice actually knows", () => {
    const lexicon = join(resolve("data/voice-models"), "kokoro-multi-lang-v1_0", "lexicon-us-en.txt");
    if (!existsSync(lexicon)) return;
    const known = new Set(readFileSync(lexicon, "utf8").split("\n").map((line) => line.slice(0, line.indexOf(" "))));
    for (const line of FILLERS) for (const word of line.toLowerCase().match(/[a-z']+/g) ?? []) expect(known.has(word), word).toBe(true);
    expect(FILLERS.join(" ")).not.toMatch(/aight/i);
  });

  it("cuts the dead air the voice leaves before and after a line, keeping a hair of it", () => {
    const samples = new Float32Array(1000);
    samples.fill(0.5, 400, 600);
    const trimmed = trimmedOf({ samples, sampleRate: 1000 });
    expect(trimmed.samples.length).toBe(200 + 2 * 30);
    expect(trimmedOf({ samples: new Float32Array(10), sampleRate: 1000 }).samples.length).toBe(10);
  });

  it("says quick reactions a bit faster than full lines, on top of each member's own pace", () => {
    expect(speedOf("maya", "Ha, facts.")).toBe(1.08);
    expect(speedOf("maya", "Okay so I'd start with who's already selling it")).toBe(1);
    expect(speedOf("jig", "Okay so that is actually a strong play!")).toBe(1.12);
  });
});
