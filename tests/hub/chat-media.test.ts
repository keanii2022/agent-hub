import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MEDIA_WORDS, mediaKindOf, mediaThumbOf, mediaToSend, sheetShapeOf, stillsEvery, takeInMedia, withMedia, withoutMedia, type RunTool } from "../../scripts/hub/chat-media";
import { deskNowOf, sendToDesk } from "../../scripts/hub/desk";
import { hallNowOf, sendToHall } from "../../scripts/hub/hall";
import { privateChatsOf, sendPrivately } from "../../scripts/hub/private-chat";
import { ownerTurnOf, type ChatDesk, type ChatToLaunch } from "../../scripts/hub/talk-to-house";
import { writeInventedCrew } from "./crew-fixture";

const VIDEO_ID = "11111111-1111-4111-8111-111111111111";
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(40)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);
const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function folder(): string {
  const made = mkdtempSync(join(tmpdir(), "agent-hub-media-"));
  temporaryFolders.push(made);
  return made;
}

async function* arriving(...parts: Buffer[]) {
  yield* parts;
}

/** Stands in for ffmpeg, ffprobe and sips: writes the files they would, and keeps what it was asked. */
function inventedTools({ seconds = "39.2", size = "588,1280", sheets = 6, breaks = false } = {}) {
  const asked: string[] = [];
  const run: RunTool = async (tool, args) => {
    asked.push([tool, ...args].join(" "));
    if (breaks) throw new Error("Invalid data found when processing input");
    if (tool === "ffprobe") return args.includes("format=duration") ? seconds : size;
    const out = args.at(-1) as string;
    for (const file of out.includes("%d") ? Array.from({ length: sheets }, (_, at) => out.replace("%d", String(at + 1))) : [out]) writeFileSync(file, "a picture");
    return "";
  };
  return { asked, run };
}

const kept = (data: string) => (existsSync(join(data, "chat-media")) ? readdirSync(join(data, "chat-media")) : []);
const makeId = () => VIDEO_ID;

describe("taking in a video or picture for a crew chat", () => {
  it("knows a file by its first bytes, never its name", () => {
    expect(mediaKindOf(MP4)).toBe("video");
    expect(mediaKindOf(JPG)).toBe("picture");
    expect(mediaKindOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBe("picture");
    expect(mediaKindOf(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypheic")]))).toBe("heic");
    expect(mediaKindOf(Buffer.from("#EXTM3U a playlist"))).toBeNull();
    expect(mediaKindOf(Buffer.alloc(0))).toBeNull();
  });

  it("keeps a video as sheets of stills with a small picture, and throws the video away", async () => {
    const data = folder();
    const { asked, run } = inventedTools();
    expect(await takeInMedia(data, arriving(MP4.subarray(0, 6), MP4.subarray(6)), { run, makeId })).toEqual({ attached: { id: VIDEO_ID, kind: "video", seconds: 39 } });
    expect(readdirSync(join(data, "chat-media", VIDEO_ID)).sort()).toEqual(["about.json", "still-1.jpg", "still-2.jpg", "still-3.jpg", "still-4.jpg", "still-5.jpg", "still-6.jpg", "thumb.jpg"]);
    expect(mediaThumbOf(data, VIDEO_ID)?.toString()).toBe("a picture");
    // H11: only files on this Mac are ever opened, so nothing in a file can make the Mac fetch a page.
    expect(asked.every((line) => line.includes("-protocol_whitelist file"))).toBe(true);
  });

  it("spreads the stills over the whole video, and lays them out by its shape", () => {
    expect(stillsEvery(10)).toBe(0.5);
    for (const seconds of [39, 60, 600]) expect(seconds / stillsEvery(seconds)).toBeLessThanOrEqual(48);
    expect(sheetShapeOf({ wide: 200, tall: 360 })).toEqual({ across: 4, down: 2 });
    expect(sheetShapeOf({ wide: 360, tall: 200 })).toEqual({ across: 2, down: 4 });
  });

  it("H12: says in plain words why one can't go in, and leaves nothing behind", async () => {
    const data = folder();
    expect(await takeInMedia(data, arriving(Buffer.from("just some words in a file")), { run: inventedTools().run })).toEqual({ reason: MEDIA_WORDS.wrongKind });
    expect(await takeInMedia(data, arriving(MP4), { run: inventedTools({ breaks: true }).run })).toEqual({ reason: MEDIA_WORDS.unreadable });
    expect(await takeInMedia(data, arriving(MP4), { run: inventedTools({ sheets: 0 }).run })).toEqual({ reason: MEDIA_WORDS.unreadable });
    expect(await takeInMedia(data, arriving(MP4), { run: inventedTools({ seconds: "2000" }).run })).toEqual({ reason: MEDIA_WORDS.tooLong });
    expect(kept(data)).toEqual([]);
  });

  it("answers nothing for a made-up id or a path dressed up as one", () => {
    const data = folder();
    for (const id of ["../../secret", VIDEO_ID, ""]) {
      expect(mediaToSend(data, id)).toBeNull();
      expect(mediaThumbOf(data, id)).toBeNull();
    }
  });

  it("splits the owner's words from the note again, and leaves other brackets alone", async () => {
    const data = folder();
    await takeInMedia(data, arriving(MP4), { run: inventedTools().run, makeId });
    const media = mediaToSend(data, VIDEO_ID)!;
    const sent = withMedia("love how clear this is\n\nhow do we do it?", media);
    expect(sent).toContain("one every 0.82 seconds");
    expect(sent).toContain("can't hear it");
    expect(sent).toContain(join(media.folder, "still-6.jpg"));
    expect(withoutMedia(sent)).toEqual({ text: "love how clear this is\n\nhow do we do it?", attached: { id: VIDEO_ID, kind: "video", seconds: 39 } });
    expect(ownerTurnOf(sent)).toEqual({ who: "you", ...withoutMedia(sent) });
    expect(withoutMedia("hi [The owner added a video]")).toEqual({ text: "hi [The owner added a video]" });
  });

  const hasTools = (() => {
    try {
      return execFileSync("ffmpeg", ["-version"]).length > 0;
    } catch {
      return false;
    }
  })();
  it.skipIf(!hasTools)("makes real stills from a real video", async () => {
    const data = folder();
    const film = join(data, "film.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=180x320:rate=10:duration=6", film]);
    expect(await takeInMedia(data, arriving(readFileSync(film)), { makeId })).toEqual({ attached: { id: VIDEO_ID, kind: "video", seconds: 6 } });
    const wide = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", join(data, "chat-media", VIDEO_ID, "still-1.jpg")]).toString().trim().split(",").map(Number);
    expect(wide[0]).toBeGreaterThan(1000);
    // 12 stills, 8 to a sheet.
    expect(readdirSync(join(data, "chat-media", VIDEO_ID)).filter((name) => name.startsWith("still-"))).toHaveLength(2);
  });
});

describe("a crew chat with a video in it", () => {
  async function inventedHub() {
    const root = folder();
    const claudeHome = join(root, "claude-home");
    const hubFolder = join(root, "agent-hub");
    mkdirSync(hubFolder, { recursive: true });
    writeInventedCrew(claudeHome);
    const launched: ChatToLaunch[] = [];
    const desk: ChatDesk = {
      street: [],
      houses: [],
      chatsFolder: join(root, "data", "chats"),
      claudeHome,
      environment: { HOME: root, HUB_PROJECTS_FOLDERS: join(root, "Projects") },
      launch: (chat) => (launched.push(chat), process.pid),
      now: new Date("2026-12-30T10:00:00.000Z"),
      notifier: null,
    };
    await takeInMedia(dirname(desk.chatsFolder), arriving(MP4), { run: inventedTools().run, makeId });
    return { desk, launched, options: { hubFolder, media: mediaToSend(dirname(desk.chatsFolder), VIDEO_ID)! } };
  }
  const shown = { who: "you", text: "how do we do this?", attached: { id: VIDEO_ID, kind: "video", seconds: 39 } };

  it("tells one crew member where the stills are, and shows only the owner's words", async () => {
    const { desk, launched, options } = await inventedHub();
    expect(sendPrivately(desk, "carmina", "how do we do this?", options)).toEqual({ sent: true });
    expect(launched[0].command.at(-1)).toBe(withMedia("how do we do this?", options.media));
    expect(privateChatsOf(desk, options).carmina.turns).toEqual([{ ...shown, at: "2026-12-30T10:00:00.000Z" }]);
  });

  it("does the same in the Hall and at the desk", async () => {
    const { desk, launched, options } = await inventedHub();
    expect(sendToHall(desk, "how do we do this?", options)).toEqual({ sent: true });
    expect(sendToDesk(desk, "how do we do this?", options)).toEqual({ sent: true });
    for (const chat of launched) expect(chat.command.at(-1)).toContain(options.media.note);
    expect(hallNowOf(desk, options).turns).toMatchObject([shown]);
    expect(deskNowOf(desk, options).turns).toMatchObject([shown]);
  });
});
