import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houseListOf } from "../../lib/hub/street-file";
import { roundWorktreeOf } from "../../scripts/hub/improve-round";
import { createPhoneServer, tokenOrNew } from "../../scripts/hub/phone-api";
import { RUN_PICTURES_FOLDER, isRunPictureName, newestRunPictureOf, runPictureBytesOf } from "../../scripts/hub/run-picture";
import { carryingChatLauncher, type ChatDesk } from "../../scripts/hub/talk-to-house";
import { PHONE_PROJECT, writeFakeHub } from "./phone-fixture";

const temporaryFolders: string[] = [];
const servers: Server[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-run-picture-"));
  temporaryFolders.push(folder);
  return folder;
}

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const PNG_BYTES = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

/** Saves a picture as a run would, modified `secondsAgo` before a fixed moment. */
function savePicture(root: string, name: string, secondsAgo: number, bytes: Buffer = PNG_BYTES): string {
  const runs = join(root, RUN_PICTURES_FOLDER);
  mkdirSync(runs, { recursive: true });
  const file = join(runs, name);
  writeFileSync(file, bytes);
  const at = new Date(Date.UTC(2026, 11, 14, 12) - secondsAgo * 1000);
  utimesSync(file, at, at);
  return file;
}

function projectFolder(): string {
  const folder = join(temporaryFolder(), "Projects", PHONE_PROJECT);
  mkdirSync(folder, { recursive: true });
  return folder;
}

describe("the newest picture a run saved", () => {
  it("H10: a house with no runs folder or no pictures in it has no picture", () => {
    const folder = projectFolder();
    expect(newestRunPictureOf(PHONE_PROJECT, folder)).toBeNull();
    mkdirSync(join(folder, RUN_PICTURES_FOLDER), { recursive: true });
    writeFileSync(join(folder, RUN_PICTURES_FOLDER, "notes.txt"), "not a picture");
    expect(newestRunPictureOf(PHONE_PROJECT, folder)).toBeNull();
  });

  it("picks the newest by modified time, then by name", () => {
    const folder = projectFolder();
    savePicture(folder, "2026-12-14-step-107-heart-house.png", 60);
    savePicture(folder, "2026-12-14-step-108-roof.webp", 10);
    savePicture(folder, "2026-12-14-step-109-door.jpg", 10);
    const newest = newestRunPictureOf(PHONE_PROJECT, folder);
    expect(newest?.name).toBe("2026-12-14-step-109-door.jpg");
    expect(newest?.from).toBe("main");
    expect(newest?.url).toMatch(/^\/api\/houses\/kite-shop\/run-picture\/2026-12-14-step-109-door\.jpg\?from=main&v=\d+$/);
  });

  it("looks in the improvement round's worktree too", () => {
    const folder = projectFolder();
    savePicture(folder, "2026-12-13-step-100-old.png", 600);
    savePicture(roundWorktreeOf(folder, PHONE_PROJECT), "2026-12-14-round.png", 5);
    expect(newestRunPictureOf(PHONE_PROJECT, folder)).toMatchObject({ name: "2026-12-14-round.png", from: "round" });
  });

  it("H3: only reads, and leaves the project's folder as it was", () => {
    const folder = projectFolder();
    savePicture(folder, "2026-12-14-step-1.png", 1);
    const before = readdirSync(folder, { recursive: true }).sort();
    newestRunPictureOf(PHONE_PROJECT, folder);
    runPictureBytesOf(PHONE_PROJECT, folder, "2026-12-14-step-1.png", "main");
    expect(readdirSync(folder, { recursive: true }).sort()).toEqual(before);
  });
});

describe("which pictures may be served", () => {
  it("takes only plain picture names", () => {
    for (const name of ["a.png", "2026-12-14-step-107-heart-house.PNG", "x.jpeg", "x.webp"]) expect(isRunPictureName(name), name).toBe(true);
    for (const name of ["..", "../a.png", "..png", "a/b.png", ".hidden.png", "a.svg", "a.txt", "a.png%2F", "a..png"]) expect(isRunPictureName(name), name).toBe(false);
  });

  it("never reaches outside the runs folder: no symlinked picture or folder out, no subfolders", () => {
    const folder = projectFolder();
    const outside = temporaryFolder();
    const secret = join(outside, "secret.png");
    writeFileSync(secret, PNG_BYTES);
    savePicture(folder, "real.png", 1);
    const runs = join(folder, RUN_PICTURES_FOLDER);
    symlinkSync(secret, join(runs, "link-out.png"));
    mkdirSync(join(runs, "deeper"));
    writeFileSync(join(runs, "deeper", "inner.png"), PNG_BYTES);
    expect(runPictureBytesOf(PHONE_PROJECT, folder, "real.png", "main")?.type).toBe("image/png");
    expect(runPictureBytesOf(PHONE_PROJECT, folder, "link-out.png", "main")).toBeNull();
    expect(runPictureBytesOf(PHONE_PROJECT, folder, "real.png", "elsewhere")).toBeNull();
    expect(runPictureBytesOf(PHONE_PROJECT, folder, "real.png", null)).toBeNull();
    expect(newestRunPictureOf(PHONE_PROJECT, folder)?.name).toBe("real.png");

    const other = projectFolder();
    mkdirSync(join(other, "docs", "screenshots"), { recursive: true });
    symlinkSync(outside, join(other, RUN_PICTURES_FOLDER));
    expect(runPictureBytesOf(PHONE_PROJECT, other, "secret.png", "main")).toBeNull();
    expect(newestRunPictureOf(PHONE_PROJECT, other)).toBeNull();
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

type Reply = { status: number; type: string; bytes: Buffer };

async function phoneHub() {
  const hub = writeFakeHub(temporaryFolder(), join(import.meta.dirname, "fake-claude.mjs"));
  const street = [{ project: PHONE_PROJECT, folder: hub.projectFolder }];
  const desk = (): ChatDesk => ({
    street,
    houses: houseListOf(street),
    chatsFolder: join(hub.root, "data", "chats"),
    claudeHome: hub.environment.CLAUDE_CONFIG_DIR,
    environment: hub.environment,
    launch: carryingChatLauncher,
    now: new Date(),
    notifier: null,
  });
  const port = await freePort();
  const tokenFile = join(hub.root, "data", "phone-token");
  const token = tokenOrNew(tokenFile);
  const files = { phone: join(hub.root, "phone"), widget: join(hub.root, "widget"), village: join(hub.root, "village") };
  const server = createPhoneServer({ host: "127.0.0.1", port, tokenFile, deskNow: desk, files });
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  let cookie = "";

  function call(method: string, path: string, body?: unknown): Promise<Reply> {
    return new Promise((done, fail) => {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      const headers = { host: `127.0.0.1:${port}`, ...(method === "POST" && { origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }), ...(cookie && { cookie }) };
      const asked = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part: Buffer) => parts.push(part));
        response.on("end", () => done({ status: response.statusCode ?? 0, type: String(response.headers["content-type"]), bytes: Buffer.concat(parts) }));
      });
      asked.on("error", fail);
      asked.end(sent);
    });
  }

  async function pair(): Promise<void> {
    const reply = await new Promise<string>((done, fail) => {
      const asked = httpRequest(
        { host: "127.0.0.1", port, method: "POST", path: "/api/pair", headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" } },
        (response) => {
          response.resume();
          done(response.headers["set-cookie"]?.[0] ?? "");
        },
      );
      asked.on("error", fail);
      asked.end(JSON.stringify({ token }));
    });
    cookie = reply.split(";")[0] ?? "";
  }

  return { hub, call, pair };
}

const json = (reply: Reply) => JSON.parse(reply.bytes.toString("utf8"));

describe("the phone's run picture", () => {
  it("H10: the house read carries no picture when the house has none", async () => {
    const { call, pair } = await phoneHub();
    await pair();
    const read = await call("GET", `/api/houses/${PHONE_PROJECT}`);
    expect(read.status).toBe(200);
    expect(json(read).runPicture).toBeNull();
  });

  it("names the newest picture in the house read and serves its bytes to a paired phone only", async () => {
    const { hub, call, pair } = await phoneHub();
    savePicture(hub.projectFolder, "2026-12-14-step-107-heart-house.png", 1);
    const picturePath = `/api/houses/${PHONE_PROJECT}/run-picture/2026-12-14-step-107-heart-house.png?from=main`;
    expect((await call("GET", picturePath)).status).toBe(401);
    await pair();
    const { runPicture } = json(await call("GET", `/api/houses/${PHONE_PROJECT}`));
    expect(runPicture).toMatchObject({ name: "2026-12-14-step-107-heart-house.png", from: "main" });
    const picture = await call("GET", runPicture.url);
    expect(picture.status).toBe(200);
    expect(picture.type).toBe("image/png");
    expect(picture.bytes.equals(PNG_BYTES)).toBe(true);
  });

  it("refuses paths that try to leave the runs folder, other methods and unknown houses", async () => {
    const { hub, call, pair } = await phoneHub();
    savePicture(hub.projectFolder, "real.png", 1);
    writeFileSync(join(hub.projectFolder, "outside.png"), PNG_BYTES);
    await pair();
    const base = `/api/houses/${PHONE_PROJECT}/run-picture`;
    for (const path of [`${base}/..%2F..%2F..%2Foutside.png?from=main`, `${base}/%2E%2E?from=main`, `${base}/real.png`, `${base}/real.png?from=..`, `${base}/a/real.png?from=main`, `/api/houses/elsewhere/run-picture/real.png?from=main`]) {
      expect((await call("GET", path)).status, path).not.toBe(200);
    }
    expect((await call("POST", `${base}/real.png?from=main`, {})).status).toBe(404);
  });
});
