import { readFileSync } from "node:fs";
import { join } from "node:path";
import { postDayOf } from "../../lib/hub/ring-detail";
import type { StreetPost } from "./phone-posts";
import type { PushPayload } from "./push";

// The phone buzzes once when a post starts waiting for Keani's OK (step 186),
// once when whoever reworks one stops without finishing (step 187), and once when
// one didn't go out, or lost a page (step 191).

/** The project's command may reach out to its posting service, so the hub asks for this far less often than it looks at its own files. */
export const POST_NEWS_EVERY_MS = 5 * 60_000;
const TOLD_FILE_NAME = "post-news.json";
/** Plenty for every post still around; older ones never come back to waiting. */
const TOLD_AT_MOST = 200;

export const postNewsFileOf = (folder: string) => join(folder, TOLD_FILE_NAME);

export function postPushOf(post: Pick<StreetPost, "project" | "id" | "title" | "goesOut">): PushPayload {
  return { title: `${postDayOf(post.goesOut)} post is ready to check`, body: post.title, house: post.project, post: `${post.project}/${post.id}` };
}

export function stuckPushOf(post: Pick<StreetPost, "project" | "id" | "title" | "goesOut">, who = "Mars"): PushPayload {
  return { title: `${who} got stuck on ${postDayOf(post.goesOut)} post`, body: `${post.title}. Tap to see why.`, house: post.project, post: `${post.project}/${post.id}` };
}

const PAGE_NAMES = { linkedin: "LinkedIn", facebook: "Facebook", instagram: "Instagram" } as const;

function namesOf(pages: StreetPost["pages"]): string {
  const names = pages.map(({ page }) => PAGE_NAMES[page]);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** How a project says it doesn't know yet, which is no reason to buzz. */
const NOT_SURE_YET = /^Not sure yet\b/;

/** The pages it was OK'd for and won't reach. */
const lostPagesOf = (post: StreetPost) => post.pages.filter(({ problem }) => problem !== null && !NOT_SURE_YET.test(problem));

function failedNewsOf(post: StreetPost): { key: string; payload: PushPayload } | null {
  const about = { house: post.project, post: `${post.project}/${post.id}` };
  const day = postDayOf(post.goesOut);
  if (post.state === "failed") return { key: JSON.stringify(["failed", post.project, post.id, post.version]), payload: { title: `${day} post didn't go out`, body: `${post.title}. Tap to see why.`, ...about } };
  const lost = post.state === "scheduled" || post.state === "out" ? lostPagesOf(post) : [];
  if (lost.length === 0) return null;
  // The same words before and after its time comes, so a page lost early doesn't buzz twice.
  const key = JSON.stringify(["lost", post.project, post.id, post.version, ...lost.map(({ page }) => page).sort()]);
  const title = post.state === "out" ? `${day} post missed ${namesOf(lost)}` : `${day} post won't reach ${namesOf(lost)}`;
  return { key, payload: { title, body: `${post.title}. Tap to see why.`, ...about } };
}

function toldIn(file: string): string[] {
  try {
    const told: unknown = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(told) ? told.filter((each) => typeof each === "string") : [];
  } catch {
    return [];
  }
}

export type PostNewsSetup = { folder: string; push: (payload: PushPayload) => void; writePrivately: (file: string, text: string) => void; stuckRunOf?: (post: StreetPost) => { runId: string; who: string } | null };

/** Buzzes for each waiting post, each stuck rework and each one that didn't go out, unless it already has. Kept in a file, so a hub restart doesn't buzz again. */
export function tellNewPosts({ folder, push, writePrivately, stuckRunOf = () => null }: PostNewsSetup, posts: readonly StreetPost[]): void {
  const file = postNewsFileOf(folder);
  const told = toldIn(file);
  const news = posts.flatMap((post) => {
    if (post.state === "waiting") return [{ key: JSON.stringify([post.project, post.id, post.version]), payload: postPushOf(post) }];
    const failed = failedNewsOf(post);
    if (failed !== null) return [failed];
    const stuck = stuckRunOf(post);
    return stuck === null ? [] : [{ key: JSON.stringify(["stuck", stuck.runId]), payload: stuckPushOf(post, stuck.who) }];
  });
  const fresh = news.filter(({ key }) => !told.includes(key));
  if (fresh.length === 0) return;
  writePrivately(file, `${JSON.stringify([...told, ...fresh.map(({ key }) => key)].slice(-TOLD_AT_MOST))}\n`);
  for (const { payload } of fresh) push(payload);
}
