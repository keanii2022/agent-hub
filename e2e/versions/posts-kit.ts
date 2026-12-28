import type { Page } from "@playwright/test";
import { PAGE } from "./stage-kit";
import type { BootedHub } from "../break-phone/boot";
import type { PostChange } from "../../scripts/hub/post-changes";

// Shared by the posts specs (step 186). Every post here is made up, and every call is answered here, so nothing reaches a real project.

const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");
const HOUR_MS = 60 * 60 * 1000;
export const fromNow = (hours: number) => new Date(Math.ceil(Date.now() / HOUR_MS) * HOUR_MS + hours * HOUR_MS).toISOString().replace(".000Z", "Z");

export type PhonePost = ReturnType<typeof madeUpPost>;

export function madeUpPost(id: string, over: Record<string, unknown> = {}) {
  return {
    project: "boxcutter",
    id,
    version: "v1",
    title: "The kettle at night",
    goesOut: fromNow(48),
    state: "waiting" as string,
    media: { file: `${id}/picture.png`, kind: "picture" as string, cover: null as string | null, hasSound: false },
    pages: [
      { page: "linkedin", words: "The kettle is on.\n\nCome by whenever: example.com/tools", link: null as string | null, problem: null as string | null },
      { page: "facebook", words: "Somebody left the kettle on.", link: null as string | null, problem: null as string | null },
      { page: "instagram", words: "Kettle's on.\n\n#kettle", link: null as string | null, problem: null as string | null },
    ],
    note: null as string | null,
    mediaUrl: `/api/posts/media/boxcutter/${id}/media`,
    coverUrl: null as string | null,
    change: null as PostChange | null,
    ...over,
  };
}

export type Answered = { project: string; id: string; version: string; choice: string; note?: string };
export type StartAsked = { project: string; id: string; version: string; note?: string };
type Reply = { status?: number; outcome: string; words: string };

/** Answers every posts call. `reply` decides what BoxCutter says, and may change `state.posts` first; "drop" loses the call. */
export async function stubPosts(page: Page, posts: PhonePost[], reply: (answer: Answered, state: { posts: PhonePost[] }) => Reply | "drop" | Promise<Reply | "drop"> = () => ({ outcome: "accepted", words: "Done." })) {
  const state = { posts, unreachable: [] as string[], down: false, answers: [] as Answered[], starts: [] as StartAsked[], onStart: (() => ({ outcome: "started", words: "" })) as (asked: StartAsked) => Reply | "drop", reads: 0, media: null as null | { contentType: string; body: Buffer } };
  await page.route("**/api/posts**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (state.down) return route.abort();
    if (path.startsWith("/api/posts/media/")) return route.fulfill(state.media ?? { contentType: "image/png", body: PICTURE });
    if (path === "/api/posts/answer") {
      const answer = route.request().postDataJSON() as Answered;
      state.answers.push(answer);
      const said = await reply(answer, state);
      if (said === "drop") return route.abort();
      const { status = 200, ...body } = said;
      return route.fulfill({ status, json: body });
    }
    if (path === "/api/posts/start") {
      const asked = route.request().postDataJSON() as StartAsked;
      state.starts.push(asked);
      const said = state.onStart(asked);
      return said === "drop" ? route.abort() : route.fulfill({ json: said });
    }
    state.reads += 1;
    return route.fulfill({ json: { posts: state.posts, unreachable: state.unreachable } });
  });
  return state;
}

/** Pairs, then opens Mars on her Posts tab, on one post when `ref` names it. Stub the posts first. */
export async function openPosts(page: Page, hub: BootedHub, { ref = "", still = true } = {}): Promise<void> {
  await page.emulateMedia({ reducedMotion: still ? "reduce" : "no-preference" });
  await page.goto(hub.pairLink);
  await page.waitForURL(`**${PAGE}`);
  await page.goto(`${hub.origin}${PAGE}?post=${encodeURIComponent(ref)}`);
  await page.locator('.tab-page[data-tab="Posts"]').waitFor();
}
