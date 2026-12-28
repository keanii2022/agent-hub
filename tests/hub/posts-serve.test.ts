import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LookedHouseEntry } from "../../config/houses";
import type { ProjectCommandRunner } from "../../lib/feed/translators/project-commands";
import { HUB_PROJECT_COMMANDS_VARIABLE } from "../../lib/hub/real-feeds";
import { FINISHED_POSTS_AT_MOST, phonePosts, POSTS_RUN_EVERY_MS, type PhonePost } from "../../scripts/hub/phone-posts";
import type { ChatDesk } from "../../scripts/hub/talk-to-house";
import { linesOf, OUT_POST, POSTS, SCHEDULED_POST, WAITING_POST } from "./posts-fixture";

const PROJECT = "kite-shop";
const CLIP = "0123456789";
const CLIP_PATH = `/api/posts/media/${PROJECT}/${WAITING_POST.id}/media`;
const COVER_PATH = `/api/posts/media/${PROJECT}/${WAITING_POST.id}/cover`;

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };

let root: string;
let projectFolder: string;
let postsFolder: string;
let printed: string | "failed";
let nowMs: number;
const servers: Server[] = [];

beforeEach(() => {
  vi.stubEnv(HUB_PROJECT_COMMANDS_VARIABLE, "");
  root = mkdtempSync(join(tmpdir(), "hub-posts-"));
  projectFolder = join(root, "kite-shop");
  postsFolder = join(projectFolder, "posts");
  mkdirSync(join(postsFolder, "kettle"), { recursive: true });
  writeFileSync(join(postsFolder, "kettle/clip.mp4"), CLIP);
  writeFileSync(join(postsFolder, "kettle/cover.png"), "cover");
  printed = linesOf(POSTS);
  nowMs = 1_000_000;
});

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function deskOf({ environment = {}, street = [PROJECT], media = "posts" }: { environment?: Record<string, string>; street?: string[]; media?: string } = {}): ChatDesk {
  const house = {
    project: PROJECT,
    lot: 0,
    build: "brick office",
    sign: "pink star",
    props: [],
    commands: { folder: projectFolder, asks: ["asks"], decide: ["decide"], posts: { media, list: ["posts"], answer: ["answer"] } },
  } as unknown as LookedHouseEntry;
  return {
    street: street.map((project) => ({ project })),
    houses: [house],
    chatsFolder: join(root, "chats"),
    claudeHome: join(root, "claude-home"),
    environment,
    launch: () => {
      throw new Error("Posts never start a chat.");
    },
    now: new Date(nowMs),
  };
}

function postsOf(run?: ProjectCommandRunner) {
  const fakeRun = vi.fn<ProjectCommandRunner>(run ?? (async () => (printed === "failed" ? "failed" : { stdout: printed })));
  return { fakeRun, posts: phonePosts({ run: fakeRun, clockMs: () => nowMs, headers: { "x-content-type-options": "nosniff" } }) };
}

async function serve(posts: ReturnType<typeof phonePosts>, desk: ChatDesk = deskOf()) {
  const calls: Promise<boolean>[] = [];
  const server = createServer((request, response) => {
    const answered = posts.call(request.method ?? "", request.url ?? "", request, response, () => desk);
    calls.push(answered);
    void answered.then((isAnswered) => {
      if (!isAnswered) response.writeHead(501).end();
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const ask = (path: string, { method = "GET", range }: { method?: string; range?: string } = {}) =>
    new Promise<Answer>((done, fail) => {
      const request = httpRequest({ port, host: "127.0.0.1", path, method, headers: range === undefined ? {} : { range } }, (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part: Buffer) => parts.push(part));
        response.on("end", () => done({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(parts).toString() }));
        response.on("error", fail);
      });
      request.on("error", fail);
      request.end();
    });
  return { ask, calls, port };
}

const listOf = (answer: Answer) => JSON.parse(answer.body) as { posts: PhonePost[]; unreachable: string[] };

describe("the list of posts", () => {
  it("gives each post with its project and where its media is", async () => {
    const { ask } = await serve(postsOf().posts);
    const answer = await ask("/api/posts");
    expect(answer.status).toBe(200);
    expect(answer.headers["x-content-type-options"]).toBe("nosniff");
    const { posts, unreachable } = listOf(answer);
    expect(unreachable).toEqual([]);
    expect(posts[0]).toMatchObject({ ...WAITING_POST, pages: WAITING_POST.pages, project: PROJECT, mediaUrl: CLIP_PATH, coverUrl: COVER_PATH });
    expect(posts.find((post) => post.id === SCHEDULED_POST.id)?.coverUrl).toBeNull();
  });

  it("puts what needs Keani first, then what's scheduled, then the newest finished ones", async () => {
    const at = (id: string, state: string, day: string) => ({ ...WAITING_POST, id, state, goesOut: `2026-12-${day}T18:00:00Z` });
    const finished = Array.from({ length: FINISHED_POSTS_AT_MOST + 2 }, (_, index) => at(`done-${index + 1}`, ["out", "pulled", "failed"][index % 3], String(index + 1).padStart(2, "0")));
    printed = linesOf([...finished, at("later", "scheduled", "30"), at("sooner", "scheduled", "28"), at("wait-late", "waiting", "31"), at("change-early", "changing", "29")]);
    const { ask } = await serve(postsOf().posts);
    const ids = listOf(await ask("/api/posts")).posts.map((post) => post.id);
    expect(ids.slice(0, 4)).toEqual(["change-early", "wait-late", "sooner", "later"]);
    expect(ids.slice(4)).toEqual(finished.map((post) => post.id).reverse().slice(0, FINISHED_POSTS_AT_MOST));
  });

  it("H8: leaves a refused post out and says so once per change", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const { posts } = postsOf();
    printed = `${linesOf([WAITING_POST])}\n{"id":"half-a-post"}`;
    const { ask } = await serve(posts);
    const first = await ask("/api/posts");
    expect(listOf(first).posts.map((post) => post.id)).toEqual([WAITING_POST.id]);
    expect(first.body).not.toContain("half-a-post");
    await posts.postsNow(deskOf(), { fresh: true });
    expect(said).toHaveBeenCalledTimes(1);
    printed += "\nnot a post";
    await posts.postsNow(deskOf(), { fresh: true });
    expect(said).toHaveBeenCalledTimes(2);
  });

  it("keeps the last posts through an outage and says the project can't be reached", async () => {
    const { posts } = postsOf();
    await posts.postsNow(deskOf());
    printed = "failed";
    nowMs += POSTS_RUN_EVERY_MS;
    const during = await posts.postsNow(deskOf());
    expect(during.posts.map((post) => post.id)).toEqual(POSTS.map((post) => post.id));
    expect(during.unreachable).toEqual([PROJECT]);
    printed = linesOf([OUT_POST]);
    nowMs += POSTS_RUN_EVERY_MS;
    expect(await posts.postsNow(deskOf())).toMatchObject({ posts: [{ id: OUT_POST.id }], unreachable: [] });
  });

  it("says a project that never answered can't be reached, a runner that throws included", async () => {
    const { posts } = postsOf(async () => {
      throw new Error("no such program");
    });
    expect(await posts.postsNow(deskOf())).toEqual({ posts: [], unreachable: [PROJECT] });
  });

  it("shares one run between callers and keeps its answer for 15 seconds", async () => {
    const { posts, fakeRun } = postsOf();
    await Promise.all(Array.from({ length: 5 }, () => posts.postsNow(deskOf())));
    nowMs += POSTS_RUN_EVERY_MS - 1;
    await posts.postsNow(deskOf());
    expect(fakeRun).toHaveBeenCalledTimes(1);
    nowMs += 1;
    await posts.postsNow(deskOf());
    expect(fakeRun).toHaveBeenCalledTimes(2);
    await posts.postsNow(deskOf(), { fresh: true });
    expect(fakeRun).toHaveBeenCalledTimes(3);
  });

  it("gives a fresh ask a run that started after it, shared by every fresh ask waiting", async () => {
    const finish: ((result: { stdout: string }) => void)[] = [];
    const { posts, fakeRun } = postsOf(() => new Promise((done) => finish.push(done)));
    const early = posts.postsNow(deskOf());
    const fresh = [posts.postsNow(deskOf(), { fresh: true }), posts.postsNow(deskOf(), { fresh: true })];
    finish[0]({ stdout: linesOf([WAITING_POST]) });
    expect((await early).posts[0].state).toBe("waiting");
    await vi.waitFor(() => expect(finish).toHaveLength(2));
    finish[1]({ stdout: linesOf([{ ...WAITING_POST, state: "scheduled" }]) });
    for (const answer of await Promise.all(fresh)) expect(answer.posts[0].state).toBe("scheduled");
    expect(fakeRun).toHaveBeenCalledTimes(2);
  });

  it("runs nothing when project commands are off, or the project isn't on the street", async () => {
    const { posts, fakeRun } = postsOf();
    const nothing = { posts: [], unreachable: [] };
    expect(await posts.postsNow(deskOf({ environment: { [HUB_PROJECT_COMMANDS_VARIABLE]: "off" } }))).toEqual(nothing);
    expect(await posts.postsNow(deskOf({ street: ["another-shop"] }))).toEqual(nothing);
    vi.stubEnv(HUB_PROJECT_COMMANDS_VARIABLE, "off");
    expect(await posts.postsNow(deskOf(), { fresh: true })).toEqual(nothing);
    expect(fakeRun).not.toHaveBeenCalled();
  });

  it("leaves every other call to the phone server", async () => {
    const { ask } = await serve(postsOf().posts);
    expect((await ask("/api/posts", { method: "POST" })).status).toBe(501);
    expect((await ask("/api/posts/answer", { method: "POST" })).status).toBe(501);
    expect((await ask(CLIP_PATH, { method: "POST" })).status).toBe(501);
  });
});

describe("a post's picture or clip", () => {
  it("sends the whole file with its type and size", async () => {
    const { ask } = await serve(postsOf().posts);
    const clip = await ask(CLIP_PATH);
    expect(clip).toMatchObject({
      status: 200,
      body: CLIP,
      headers: { "content-type": "video/mp4", "content-length": "10", "accept-ranges": "bytes", "cache-control": "private, no-cache", "x-content-type-options": "nosniff" },
    });
    expect(await ask(COVER_PATH)).toMatchObject({ status: 200, body: "cover", headers: { "content-type": "image/png" } });
  });

  it.each([
    ["bytes=0-1", "01", "bytes 0-1/10"],
    ["bytes=4-", "456789", "bytes 4-9/10"],
    ["bytes=-3", "789", "bytes 7-9/10"],
    ["bytes=8-500", "89", "bytes 8-9/10"],
    ["bytes=-500", CLIP, "bytes 0-9/10"],
  ])("sends just the piece asked for: %s", async (range, body, contentRange) => {
    const { ask } = await serve(postsOf().posts);
    expect(await ask(CLIP_PATH, { range })).toMatchObject({ status: 206, body, headers: { "content-range": contentRange, "content-length": String(body.length) } });
  });

  it.each(["bytes=10-", "bytes=50-60", "bytes=-0"])("says 416 to a piece that isn't there: %s", async (range) => {
    const { ask } = await serve(postsOf().posts);
    expect(await ask(CLIP_PATH, { range })).toMatchObject({ status: 416, headers: { "content-range": "bytes */10" } });
  });

  it.each(["bytes=0-1,4-5", "bytes=-", "bytes=5-2", "pages=1-2", "junk"])("sends the whole file for a range it can't use: %s", async (range) => {
    const { ask } = await serve(postsOf().posts);
    const answer = await ask(CLIP_PATH, { range });
    expect(answer).toMatchObject({ status: 200, body: CLIP });
    expect(answer.headers["content-range"]).toBeUndefined();
  });

  it("answers HEAD with the headers and no body", async () => {
    const { ask } = await serve(postsOf().posts);
    expect(await ask(CLIP_PATH, { method: "HEAD" })).toMatchObject({ status: 200, body: "", headers: { "content-length": "10", "accept-ranges": "bytes" } });
  });

  it("sends an empty file as empty", async () => {
    writeFileSync(join(postsFolder, "kettle/clip.mp4"), "");
    const { ask } = await serve(postsOf().posts);
    expect(await ask(CLIP_PATH)).toMatchObject({ status: 200, body: "", headers: { "content-length": "0" } });
    expect((await ask(CLIP_PATH, { range: "bytes=0-1" })).status).toBe(416);
  });

  it("H3: refuses a link that leads out of the posts folder", async () => {
    writeFileSync(join(projectFolder, "secret.mp4"), "secret");
    rmSync(join(postsFolder, "kettle/clip.mp4"));
    symlinkSync(join(projectFolder, "secret.mp4"), join(postsFolder, "kettle/clip.mp4"));
    const { ask } = await serve(postsOf().posts);
    const answer = await ask(CLIP_PATH);
    expect(answer.status).toBe(404);
    expect(answer.body).not.toContain("secret");
  });

  it("H3: refuses a posts folder that is itself outside the project", async () => {
    mkdirSync(join(root, "elsewhere/kettle"), { recursive: true });
    writeFileSync(join(root, "elsewhere/kettle/clip.mp4"), "secret");
    symlinkSync(join(root, "elsewhere"), join(projectFolder, "linked-posts"));
    for (const media of ["linked-posts", "../elsewhere"]) {
      const { ask } = await serve(postsOf().posts, deskOf({ media }));
      expect((await ask(CLIP_PATH)).status).toBe(404);
    }
  });

  it("H3: opens nothing the phone names itself", async () => {
    const { ask } = await serve(postsOf().posts);
    const base = `/api/posts/media/${PROJECT}`;
    const wrong = [
      `${base}/no-such-post/media`,
      `${base}/${WAITING_POST.id}/kettle%2Fclip.mp4`,
      `${base}/${WAITING_POST.id}/media/extra`,
      `${base}/..%2F..%2Fsecret/media`,
      `${base}/%E0%A4%A/media`,
      `/api/posts/media/another-shop/${WAITING_POST.id}/media`,
      `${base}/${SCHEDULED_POST.id}/cover`,
      `${base}/${SCHEDULED_POST.id}/media`,
    ];
    for (const path of wrong) {
      const answer = await ask(path);
      expect(answer.status, path).toBe(404);
      expect(JSON.parse(answer.body), path).toEqual({ reason: expect.any(String) });
    }
  });

  it("stops reading the clip when the phone hangs up", async () => {
    truncateSync(join(postsFolder, "kettle/clip.mp4"), 200 * 1024 * 1024);
    const { posts } = postsOf();
    const { ask, calls, port } = await serve(posts);
    await new Promise<void>((done) => {
      const request = httpRequest({ port, host: "127.0.0.1", path: CLIP_PATH }, (response) => {
        response.on("error", () => {});
        response.once("data", () => {
          response.destroy();
          done();
        });
      });
      request.on("error", () => {});
      request.end();
    });
    await expect(Promise.all(calls)).resolves.toEqual([true]);
    expect((await ask(CLIP_PATH, { range: "bytes=0-9" })).body).toBe(CLIP);
  });
});
