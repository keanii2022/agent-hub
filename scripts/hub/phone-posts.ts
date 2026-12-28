// The projects' social posts on the phone (step 186): the list, and each
// post's picture or clip. The phone never names a file. It names a post, and
// the hub opens that post's own media, only inside the project's posts folder.

import { constants } from "node:fs";
import { open, realpath, type FileHandle } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import type { HouseCommands } from "../../config/houses";
import { readPosts, type PostsReading, type PostState, type ProjectPost } from "../../lib/feed/posts";
import { fullFolder } from "../../lib/feed/translators/house-folders";
import type { ProjectCommandRunner } from "../../lib/feed/translators/project-commands";
import { projectsWithCommands, type ProjectWithCommands } from "../../lib/hub/real-feeds";
import type { PostChange, PostChanges } from "./post-changes";
import type { ChatDesk } from "./talk-to-house";

export type StreetPost = ProjectPost & { project: string };
export type PostsNow = { posts: StreetPost[]; unreachable: string[] };
export type PhonePost = StreetPost & { mediaUrl: string; coverUrl: string | null; change: PostChange | null };

export type PhonePostsOptions = {
  run?: ProjectCommandRunner;
  timeoutMs?: number;
  clockMs?: () => number;
  /** The reworks of sent-back posts (step 187). */
  changes?: Pick<PostChanges, "changeOf" | "lastEndedMs">;
  /** Sent with every answer: the phone server's security headers. */
  headers?: Record<string, string>;
};

export const POSTS_RUN_EVERY_MS = 15_000;
export const FINISHED_POSTS_AT_MOST = 12;

const POSTS_PATH = "/api/posts";
const MEDIA_PREFIX = `${POSTS_PATH}/media/`;
const NOTHING_HERE = { reason: "Nothing here." };

const MEDIA_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

type Kept = {
  posts: ProjectPost[];
  isReached: boolean;
  refusedCount: number;
  ranAtMs: number | null;
  /** When the newest look at the project began: anything that changed after it may be missing. */
  beganAtMs: number;
  running: Promise<void> | null;
  nextRun: Promise<void> | null;
};

type ByteRange = { start: number; end: number };

const SHELF_OF: Record<PostState, "needs Keani" | "scheduled" | "finished"> = {
  waiting: "needs Keani",
  changing: "needs Keani",
  scheduled: "scheduled",
  out: "finished",
  pulled: "finished",
  failed: "finished",
};

function inPhoneOrder(posts: readonly StreetPost[]): StreetPost[] {
  const soonestFirst = [...posts].sort((one, other) => Date.parse(one.goesOut) - Date.parse(other.goesOut));
  const onShelf = (shelf: (typeof SHELF_OF)[PostState]) => soonestFirst.filter((post) => SHELF_OF[post.state] === shelf);
  return [...onShelf("needs Keani"), ...onShelf("scheduled"), ...onShelf("finished").reverse().slice(0, FINISHED_POSTS_AT_MOST)];
}

function phonePostOf(post: StreetPost, change: PostChange | null): PhonePost {
  const base = `${MEDIA_PREFIX}${encodeURIComponent(post.project)}/${encodeURIComponent(post.id)}`;
  return { ...post, mediaUrl: `${base}/media`, coverUrl: post.media.cover === null ? null : `${base}/cover`, change };
}

/** The part of the file a Range header asks for; "whole" for one the hub can't parse or that asks for several. */
function rangeOf(header: string | undefined, size: number): ByteRange | "whole" | "can't be met" {
  const [, first = "", last = ""] = /^bytes=(\d*)-(\d*)$/i.exec(header?.trim() ?? "") ?? [];
  if (first === "" && last === "") return "whole";
  if (first === "") {
    const length = Math.min(Number(last), size);
    return length === 0 ? "can't be met" : { start: size - length, end: size - 1 };
  }
  const start = Number(first);
  if (last !== "" && Number(last) < start) return "whole";
  if (start >= size) return "can't be met";
  return { start, end: last === "" ? size - 1 : Math.min(Number(last), size - 1) };
}

const isWithin = (path: string, folder: string) => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** The media file, open for reading; null when it's missing, not a file, or really somewhere outside the posts folder. */
async function openMedia(commands: HouseCommands, file: string): Promise<{ handle: FileHandle; size: number } | null> {
  if (commands.posts === undefined) return null;
  let handle: FileHandle | null = null;
  try {
    const projectFolder = await realpath(fullFolder(commands.folder));
    const postsFolder = await realpath(join(projectFolder, commands.posts.media));
    const realFile = await realpath(join(postsFolder, file));
    if (!isWithin(postsFolder, projectFolder) || !isWithin(realFile, postsFolder)) return null;
    // NOFOLLOW: a link swapped in after the check is refused. NONBLOCK: a named pipe can't hang the open.
    handle = await open(realFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const about = await handle.stat();
    if (about.isFile()) return { handle, size: about.size };
  } catch {
    // Missing or unreadable: the phone gets the same "nothing here".
  }
  await handle?.close();
  return null;
}

export function phonePosts({ run, timeoutMs, clockMs = Date.now, changes, headers = {} }: PhonePostsOptions = {}) {
  const keptByProject = new Map<string, Kept>();

  function keptOf(project: string): Kept {
    let kept = keptByProject.get(project);
    if (kept === undefined) {
      kept = { posts: [], isReached: false, refusedCount: 0, ranAtMs: null, beganAtMs: 0, running: null, nextRun: null };
      keptByProject.set(project, kept);
    }
    return kept;
  }

  async function runList({ project, commands }: ProjectWithCommands, kept: Kept): Promise<void> {
    let reading: PostsReading | "failed";
    kept.beganAtMs = clockMs();
    try {
      reading = await readPosts({ commands, run, timeoutMs });
    } catch {
      reading = "failed";
    }
    kept.ranAtMs = clockMs();
    kept.isReached = reading !== "failed";
    if (reading === "failed") return;
    kept.posts = reading.posts;
    if (reading.refused.length > 0 && reading.refused.length !== kept.refusedCount) {
      console.error(`${project}: ${reading.refused.length} of its posts couldn't be read and were left out.`);
    }
    kept.refusedCount = reading.refused.length;
  }

  function startLook(source: ProjectWithCommands, kept: Kept): Promise<void> {
    kept.running ??= runList(source, kept).finally(() => {
      kept.running = null;
    });
    return kept.running;
  }

  /** A run that starts after this call: one already going may have read the posts before an answer landed. */
  function startFreshRun(source: ProjectWithCommands, kept: Kept): Promise<void> {
    if (kept.running === null) return startLook(source, kept);
    kept.nextRun ??= kept.running.then(() => {
      kept.nextRun = null;
      return startLook(source, kept);
    });
    return kept.nextRun;
  }

  // Both are looked at, so "off" in either one keeps the hub away from the real projects.
  function sourcesOf(desk: ChatDesk): ProjectWithCommands[] {
    const environment = { ...process.env, ...desk.environment };
    return projectsWithCommands(desk.houses, [], environment).filter(
      ({ project, commands }) => commands.posts !== undefined && desk.street.some((house) => house.project === project),
    );
  }

  async function postsNow(desk: ChatDesk, { fresh = false }: { fresh?: boolean } = {}): Promise<PostsNow> {
    // A rework that just ended may have put a new version in front of Keani, so posts read before that don't count.
    const reworkEndedMs = changes?.lastEndedMs() ?? 0;
    const read = await Promise.all(
      sourcesOf(desk).map(async (source) => {
        const kept = keptOf(source.project);
        const isRecent = kept.ranAtMs !== null && clockMs() - kept.ranAtMs < POSTS_RUN_EVERY_MS;
        const isOutOfDate = kept.ranAtMs !== null && kept.beganAtMs < reworkEndedMs;
        if (fresh || isOutOfDate) await startFreshRun(source, kept);
        else if (!isRecent) await startLook(source, kept);
        return { project: source.project, posts: kept.posts, isReached: kept.isReached };
      }),
    );
    return {
      posts: read.flatMap(({ project, posts }) => posts.map((post) => ({ ...post, project }))),
      unreachable: read.filter(({ isReached }) => !isReached).map(({ project }) => project),
    };
  }

  function sendJson(response: ServerResponse, status: number, body: unknown, more: Record<string, string> = {}): void {
    response.writeHead(status, { ...headers, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...more });
    response.end(JSON.stringify(body));
  }

  async function mediaFileOf(path: string, desk: ChatDesk): Promise<{ file: string; commands: HouseCommands } | null> {
    let pieces: string[];
    try {
      pieces = path.slice(MEDIA_PREFIX.length).split("/").map(decodeURIComponent);
    } catch {
      return null;
    }
    const [project, id, part] = pieces;
    if (pieces.length !== 3 || (part !== "media" && part !== "cover")) return null;
    const source = sourcesOf(desk).find((each) => each.project === project);
    if (source === undefined) return null;
    const post = (await postsNow(desk)).posts.find((each) => each.project === project && each.id === id);
    const file = part === "media" ? post?.media.file : post?.media.cover;
    return typeof file === "string" ? { file, commands: source.commands } : null;
  }

  async function sendMedia(path: string, request: IncomingMessage, response: ServerResponse, desk: ChatDesk): Promise<void> {
    const found = await mediaFileOf(path, desk);
    const opened = found === null ? null : await openMedia(found.commands, found.file);
    if (found === null || opened === null) return sendJson(response, 404, NOTHING_HERE);
    const { handle, size } = opened;
    try {
      // HTTP gives Range a meaning on GET only.
      const range = request.method === "GET" ? rangeOf(request.headers.range, size) : "whole";
      if (range === "can't be met") {
        return sendJson(response, 416, { reason: "That part of the clip doesn't exist." }, { "accept-ranges": "bytes", "content-range": `bytes */${size}` });
      }
      const { start, end } = range === "whole" ? { start: 0, end: size - 1 } : range;
      response.writeHead(range === "whole" ? 200 : 206, {
        ...headers,
        "content-type": MEDIA_TYPES[extname(found.file).toLowerCase()],
        "cache-control": "private, no-cache",
        "accept-ranges": "bytes",
        "content-length": end - start + 1,
        ...(range === "whole" ? {} : { "content-range": `bytes ${start}-${end}/${size}` }),
      });
      if (request.method === "HEAD" || size === 0) return void response.end();
      // pipeline destroys the file stream when the phone hangs up; that is no error of the hub's.
      await pipeline(handle.createReadStream({ start, end }), response).catch(() => response.destroy());
    } finally {
      await handle.close().catch(() => {});
    }
  }

  /** True when it answered; false leaves the call to the rest of the phone server. */
  async function call(method: string, path: string, request: IncomingMessage, response: ServerResponse, deskNow: () => ChatDesk): Promise<boolean> {
    if (method === "GET" && path === POSTS_PATH) {
      const { posts, unreachable } = await postsNow(deskNow());
      sendJson(response, 200, { posts: inPhoneOrder(posts).map((post) => phonePostOf(post, changes?.changeOf(post) ?? null)), unreachable });
      return true;
    }
    if ((method === "GET" || method === "HEAD") && path.startsWith(MEDIA_PREFIX)) {
      await sendMedia(path, request, response, deskNow());
      return true;
    }
    return false;
  }

  return { postsNow, call };
}
