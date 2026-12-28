// The words around a post (step 186): its day, its pages, and how it ended. No page parts here, so tests can read them plain.

export const PAGE_NAMES = { linkedin: "LinkedIn", facebook: "Facebook", instagram: "Instagram" };
const PROJECT_NAMES = { boxcutter: "BoxCutter" };

export const projectNameOf = (project) => PROJECT_NAMES[project] ?? project.replace(/-/g, " ");

const DAY_MS = 24 * 60 * 60 * 1000;
const midnightOf = (time) => new Date(time.getFullYear(), time.getMonth(), time.getDate());
/** Whole days from today, by the calendar: rounding takes care of the hour the clocks change. */
const daysAway = (when, now) => Math.round((midnightOf(when) - midnightOf(now)) / DAY_MS);

function clockOf(when) {
  const hour = when.getHours() % 12 || 12;
  const minutes = when.getMinutes();
  return `${hour}${minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`}${when.getHours() < 12 ? "am" : "pm"}`;
}

/** "Today", "Tomorrow", "Yesterday", "Thursday" (within 6 days either way), else "Jan 8". */
export function dayOf(goesOut, now = new Date()) {
  const when = new Date(goesOut);
  const away = daysAway(when, now);
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  if (away === -1) return "Yesterday";
  if (Math.abs(away) <= 6) return when.toLocaleDateString("en-US", { weekday: "long" });
  return when.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "Thursday, 4pm" */
export const whenOf = (goesOut, now = new Date()) => `${dayOf(goesOut, now)}, ${clockOf(new Date(goesOut))}`;

/** The same, inside a sentence: "today, 4pm", but "Thursday, 4pm" and "Jan 8, 4pm" keep their capital. */
export const whenInside = (goesOut, now = new Date()) => whenOf(goesOut, now).replace(/^(Today|Tomorrow|Yesterday)/, (day) => day.toLowerCase());

/** "LinkedIn, Facebook, Instagram" */
export const pagesOf = (post) => post.pages.map(({ page }) => PAGE_NAMES[page]).join(", ");

/** "Facebook and Instagram", or with `or`. */
export function namesOf(pages, between = "and") {
  const names = pages.map(({ page }) => PAGE_NAMES[page]);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${between} ${names.at(-1)}`;
}

/** The pages it went to and the pages that turned it down. */
export function splitPages(post) {
  return { took: post.pages.filter((each) => each.problem === null), refused: post.pages.filter((each) => each.problem !== null) };
}

function notOn(post) {
  const { refused } = splitPages(post);
  return refused.length === 0 ? "" : `, not on ${namesOf(refused, "or")}`;
}

/** Its day came and went while it still waited: it never went out (no answer means it doesn't). */
export const isMissed = (post, now = new Date()) => post.state === "waiting" && new Date(post.goesOut) <= now;

/** It went out, but not everywhere: what the bar says, and the draft for Mars. */
export function oneSidedWords(post) {
  const { took, refused } = splitPages(post);
  const words = took.length === 0 ? "" : took.length === 2 && refused.length === 1 ? "The other two went out." : `${namesOf(took)} went out.`;
  return { title: `${namesOf(refused)} didn't take it`, words, draft: `“${post.title}” didn't go out on ${namesOf(refused, "or")}. ` };
}

/** OK'd and on its way: what the bar says, and whether something needs a look. */
export function scheduledWords(post, now = new Date()) {
  const { took, refused } = splitPages(post);
  const when = whenInside(post.goesOut, now);
  const note = post.note === null ? "" : ` ${post.note}`;
  if (refused.length === 0) return { title: "You OK'd it", words: `Goes out ${when}.${note}`, isBad: false };
  const why = refused.map(({ page, problem }) => (refused.length === 1 ? problem : `${PAGE_NAMES[page]}: ${problem}`)).join(" ");
  const rest = took.length === 0 ? "" : `Goes out ${when} on ${namesOf(took)}. `;
  return { title: `Not going out on ${namesOf(refused, "or")}`, words: `${rest}${why}`, isBad: true };
}

/** What the line under its title says: when it goes out, when it went out, or when it would have. */
export function standingOf(post, now = new Date()) {
  if (post.state === "out") return `Went out ${whenInside(post.goesOut, now)}${notOn(post)}`;
  if (post.state === "scheduled") return `${whenOf(post.goesOut, now)}${notOn(post)}`;
  const neverWent = post.state === "pulled" || post.state === "failed" || isMissed(post, now);
  return neverWent ? `Was for ${whenInside(post.goesOut, now)}` : whenOf(post.goesOut, now);
}

const ADDRESS_OR_TAG = /https?:\/\/\S+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?|#[\p{L}\p{N}_]+/giu;

/** The words in order, cut where a web address or a hashtag starts and ends: `{ text, isMarked }`. */
export function markedParts(words) {
  const parts = [];
  let done = 0;
  for (const found of words.matchAll(ADDRESS_OR_TAG)) {
    const text = found[0].replace(/[.,!?:;)\]"'”’]+$/, "");
    if (found.index > done) parts.push({ text: words.slice(done, found.index), isMarked: false });
    parts.push({ text, isMarked: true });
    done = found.index + text.length;
  }
  if (done < words.length) parts.push({ text: words.slice(done), isMarked: false });
  return parts;
}

/** 0:32 */
export const minutesOf = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
