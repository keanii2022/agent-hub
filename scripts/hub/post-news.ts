import { readFileSync } from "node:fs";
import { join } from "node:path";
import { postDayOf } from "../../lib/hub/ring-detail";
import type { StreetPost } from "./phone-posts";
import type { PushPayload } from "./push";

// The phone buzzes once when a post starts waiting for Keani's OK (step 186),
// and once when Mars stops on one they sent back without finishing (step 187).

/** The project's command may reach out to its posting service, so the hub asks for this far less often than it looks at its own files. */
export const POST_NEWS_EVERY_MS = 5 * 60_000;
const TOLD_FILE_NAME = "post-news.json";
/** Plenty for every post still around; older ones never come back to waiting. */
const TOLD_AT_MOST = 200;

export const postNewsFileOf = (folder: string) => join(folder, TOLD_FILE_NAME);

export function postPushOf(post: Pick<StreetPost, "project" | "id" | "title" | "goesOut">): PushPayload {
  return { title: `${postDayOf(post.goesOut)} post is ready to check`, body: post.title, house: post.project, post: `${post.project}/${post.id}` };
}

export function stuckPushOf(post: Pick<StreetPost, "project" | "id" | "title" | "goesOut">): PushPayload {
  return { title: `Mars got stuck on ${postDayOf(post.goesOut)} post`, body: `${post.title}. Tap to see why.`, house: post.project, post: `${post.project}/${post.id}` };
}

function toldIn(file: string): string[] {
  try {
    const told: unknown = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(told) ? told.filter((each) => typeof each === "string") : [];
  } catch {
    return [];
  }
}

export type PostNewsSetup = { folder: string; push: (payload: PushPayload) => void; writePrivately: (file: string, text: string) => void; stuckRunOf?: (post: StreetPost) => string | null };

/** Buzzes for each waiting post and each stuck rework it hasn't told about. Kept in a file, so a hub restart doesn't buzz again. */
export function tellNewPosts({ folder, push, writePrivately, stuckRunOf = () => null }: PostNewsSetup, posts: readonly StreetPost[]): void {
  const file = postNewsFileOf(folder);
  const told = toldIn(file);
  const news = posts.flatMap((post) => {
    if (post.state === "waiting") return [{ key: JSON.stringify([post.project, post.id, post.version]), payload: postPushOf(post) }];
    const stuckRun = stuckRunOf(post);
    return stuckRun === null ? [] : [{ key: JSON.stringify(["stuck", stuckRun]), payload: stuckPushOf(post) }];
  });
  const fresh = news.filter(({ key }) => !told.includes(key));
  if (fresh.length === 0) return;
  writePrivately(file, `${JSON.stringify([...told, ...fresh.map(({ key }) => key)].slice(-TOLD_AT_MOST))}\n`);
  for (const { payload } of fresh) push(payload);
}
