import type { HouseCommands } from "../../config/houses";
import { PROJECT_COMMAND_TIMEOUT_MS, runProjectCommand, type ProjectCommandRunner } from "./translators/project-commands";

// A project's social posts (step 186), from the `posts` commands its house
// names. `list` prints one JSON object per line, shaped like ProjectPost. The
// hub only runs the command and reads what it prints; it never talks to the
// posting service itself (H3, H11). A post that doesn't say enough is refused,
// never guessed (H8).

export const POST_STATES = ["waiting", "changing", "scheduled", "out", "pulled", "failed"] as const;
export type PostState = (typeof POST_STATES)[number];

export const POST_PAGES = ["linkedin", "facebook", "instagram"] as const;
export type PostPageName = (typeof POST_PAGES)[number];

export type PostPage = {
  page: PostPageName;
  words: string;
  /** Where it is, once it's out on this page. */
  link: string | null;
  /** Why this one page didn't take it, in plain words. */
  problem: string | null;
};

export type PostMedia = {
  /** Inside the project's posts folder, never outside it. */
  file: string;
  kind: "video" | "picture";
  cover: string | null;
  hasSound: boolean;
};

export type ProjectPost = {
  id: string;
  /** Changes whenever the words, media or time do. It goes back with the answer, so an OK never lands on something Keani didn't see. */
  version: string;
  title: string;
  /** UTC, for example 2026-12-31T23:00:00Z. */
  goesOut: string;
  state: PostState;
  media: PostMedia;
  pages: PostPage[];
  /** The note it was sent back with, or why the whole post failed. */
  note: string | null;
};

export type PostsReading = { posts: ProjectPost[]; refused: string[] };

const POST_PARTS = ["id", "version", "title", "goesOut", "state", "media", "pages", "note"];
const MEDIA_PARTS = ["file", "kind", "cover", "hasSound"];
const PAGE_PARTS = ["page", "words", "link", "problem"];
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const MEDIA_ENDINGS = { video: /\.(mp4|mov)$/i, picture: /\.(png|jpe?g|webp)$/i };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const isMissing = (value: unknown): value is null | undefined => value === undefined || value === null;
const strangePartOf = (value: Record<string, unknown>, known: string[]) => Object.keys(value).find((part) => !known.includes(part));

/** A path that stays in its folder: plain names between slashes, so no "..", no hidden files, nothing absolute. */
export function isInsidePath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 300 && value.split("/").every((name) => PLAIN_NAME.test(name));
}

function isHttps(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function readMedia(value: unknown): PostMedia | string {
  if (!isRecord(value)) return "has no picture or clip.";
  const strange = strangePartOf(value, MEDIA_PARTS);
  if (strange !== undefined) return `has a picture or clip with a part the hub doesn't know: ${strange}.`;
  const { file, kind, cover, hasSound } = value;
  if (kind !== "video" && kind !== "picture") return "doesn't say if it's a picture or a clip.";
  if (!isInsidePath(file) || !MEDIA_ENDINGS[kind].test(file)) return "names a picture or clip the hub can't open.";
  if (!isMissing(cover) && !(isInsidePath(cover) && MEDIA_ENDINGS.picture.test(cover))) return "names a cover the hub can't open.";
  if (!isMissing(hasSound) && typeof hasSound !== "boolean") return "says whether it has sound in a way the hub can't read.";
  return { file, kind, cover: cover ?? null, hasSound: hasSound === true };
}

function readPage(value: unknown): PostPage | string {
  if (!isRecord(value)) return "has a page that isn't written as one.";
  const strange = strangePartOf(value, PAGE_PARTS);
  if (strange !== undefined) return `has a page with a part the hub doesn't know: ${strange}.`;
  const { words, link, problem } = value;
  const page = POST_PAGES.find((known) => known === value.page);
  if (page === undefined) return "names a page the hub doesn't know.";
  if (!isText(words)) return `has no words for ${page}.`;
  if (!isMissing(link) && !isHttps(link)) return `has a link for ${page} the hub can't open.`;
  if (!isMissing(problem) && !isText(problem)) return `has a problem on ${page} the hub can't read.`;
  return { page, words, link: link ?? null, problem: problem ?? null };
}

/** One printed line as a post, or why it can't be one. */
export function readPost(text: string): ProjectPost | string {
  let printed: unknown;
  try {
    printed = JSON.parse(text);
  } catch {
    return "This line isn't written as a post.";
  }
  if (!isRecord(printed)) return "This line isn't written as a post.";
  const { id, version, title, goesOut, note } = printed;
  if (typeof id !== "string" || !PLAIN_NAME.test(id)) return "This post has no id the hub can use.";
  const no = (why: string) => `Post "${id}" ${why}`;
  const strange = strangePartOf(printed, POST_PARTS);
  if (strange !== undefined) return no(`has a part the hub doesn't know: ${strange}.`);
  if (typeof version !== "string" || !PLAIN_NAME.test(version)) return no("doesn't say which version it is.");
  if (!isText(title)) return no("has no title.");
  if (typeof goesOut !== "string" || !UTC_TIME.test(goesOut) || Number.isNaN(Date.parse(goesOut))) return no("doesn't say when it goes out.");
  const state = POST_STATES.find((known) => known === printed.state);
  if (state === undefined) return no("doesn't say where it stands.");
  if (!isMissing(note) && !isText(note)) return no("has a note the hub can't read.");
  const media = readMedia(printed.media);
  if (typeof media === "string") return no(media);
  if (!Array.isArray(printed.pages) || printed.pages.length === 0) return no("isn't going to any page.");
  const pages: PostPage[] = [];
  for (const page of printed.pages.map(readPage)) {
    if (typeof page === "string") return no(page);
    if (pages.some((earlier) => earlier.page === page.page)) return no(`names ${page.page} twice.`);
    pages.push(page);
  }
  return { id, version, title, goesOut, state, media, pages, note: note ?? null };
}

export type PostsSetup = { commands: HouseCommands; run?: ProjectCommandRunner; timeoutMs?: number };

/** The project's posts right now; "failed" when its command didn't finish or printed only junk, so an outage never reads as "no posts". */
export async function readPosts({ commands, run = runProjectCommand, timeoutMs = PROJECT_COMMAND_TIMEOUT_MS }: PostsSetup): Promise<PostsReading | "failed"> {
  if (commands.posts === undefined) return { posts: [], refused: [] };
  const ran = await run({ folder: commands.folder, args: commands.posts.list, timeoutMs });
  if (ran === "failed") return "failed";
  const reading: PostsReading = { posts: [], refused: [] };
  for (const text of ran.stdout.split("\n").filter((line) => line.trim() !== "")) {
    const post = readPost(text);
    if (typeof post === "string") reading.refused.push(post);
    else if (reading.posts.some((earlier) => earlier.id === post.id)) reading.refused.push(`Post "${post.id}" was printed twice.`);
    else reading.posts.push(post);
  }
  return reading.posts.length === 0 && reading.refused.length > 0 ? "failed" : reading;
}
