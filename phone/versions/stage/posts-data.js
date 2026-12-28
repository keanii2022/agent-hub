// The posts as the hub last read them (step 186), shared by Mars's Posts tab and the dot on her name.
import { at, get, post as send } from "../home/api.js";

let seen = null;
let reading = null;
const listeners = new Set();

/** The last good read: `{ posts, unreachable }`, or null before the first one. */
export const postsSeen = () => seen;

/** Runs `then(seen)` after every good read. */
export function onPosts(then) {
  listeners.add(then);
  return () => listeners.delete(then);
}

/** Reads the posts. `fresh` asks the project again right now instead of taking what the hub read a moment ago. Throws when the Mac can't be reached. */
export function readPosts({ fresh = false } = {}) {
  if (reading !== null && !fresh) return reading;
  const mine = get(fresh ? "posts/fresh" : "posts")
    .then((answer) => {
      if (!Array.isArray(answer?.posts)) throw new Error(answer?.reason ?? "no posts");
      // A slower, older read never covers a newer one.
      if (reading === mine) {
        seen = answer;
        for (const then of listeners) then(seen);
      }
      return answer;
    })
    .finally(() => {
      if (reading === mine) reading = null;
    });
  reading = mine;
  return mine;
}

export const postRefOf = (post) => `${post.project}/${post.id}`;
export const waitingPosts = (now = Date.now()) => (seen?.posts ?? []).filter((post) => post.state === "waiting" && Date.parse(post.goesOut) > now);

/** Starts Mars on a post Keani sent back; without a note she works from the last one. `{ outcome: "started" | "not_started", words }`. Throws when the Mac can't be reached. */
export const startMars = (post, note) => send(at("posts", "start"), { project: post.project, id: post.id, version: post.version, ...(note !== undefined && { note }) });
export const isMarsOn = (post) => post.state === "changing" && post.change?.state === "working";

/** Keani's answer: `{ outcome: "accepted" | "refused" | "no_answer" | "not_sent" | "unreachable", words }`: only "refused" is the project's own no. Throws when the Mac can't be reached. */
export const answerPost = (post, choice, note) => send(at("posts", "answer"), { project: post.project, id: post.id, version: post.version, choice, ...(note !== undefined && { note }) });
