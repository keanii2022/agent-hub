import { readFileSync } from "node:fs";
import { join } from "node:path";
import { postDayOf } from "../../lib/hub/ring-detail";
import type { StreetPost } from "./phone-posts";
import type { PushPayload } from "./push";

// The phone buzzes once when a post starts waiting for Keani's OK (step 186).

/** The project's command may reach out to its posting service, so the hub asks for this far less often than it looks at its own files. */
export const POST_NEWS_EVERY_MS = 5 * 60_000;
const TOLD_FILE_NAME = "post-news.json";
/** Plenty for every post still around; older ones never come back to waiting. */
const TOLD_AT_MOST = 200;

export const postNewsFileOf = (folder: string) => join(folder, TOLD_FILE_NAME);

export function postPushOf(post: Pick<StreetPost, "project" | "id" | "title" | "goesOut">): PushPayload {
  return { title: `${postDayOf(post.goesOut)} post is ready to check`, body: post.title, house: post.project, post: `${post.project}/${post.id}` };
}

function toldIn(file: string): string[] {
  try {
    const told: unknown = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(told) ? told.filter((each) => typeof each === "string") : [];
  } catch {
    return [];
  }
}

export type PostNewsSetup = { folder: string; push: (payload: PushPayload) => void; writePrivately: (file: string, text: string) => void };

/** Buzzes for each waiting post it hasn't told about, a reworked one included. Kept in a file, so a hub restart doesn't buzz again. */
export function tellNewPosts({ folder, push, writePrivately }: PostNewsSetup, posts: readonly StreetPost[]): void {
  const file = postNewsFileOf(folder);
  const told = toldIn(file);
  const keyOf = (post: StreetPost) => JSON.stringify([post.project, post.id, post.version]);
  const fresh = posts.filter((post) => post.state === "waiting" && !told.includes(keyOf(post)));
  if (fresh.length === 0) return;
  writePrivately(file, `${JSON.stringify([...told, ...fresh.map(keyOf)].slice(-TOLD_AT_MOST))}\n`);
  for (const post of fresh) push(postPushOf(post));
}
