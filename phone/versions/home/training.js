// The "learned lately" strip on a crew profile: their last three lessons from
// /api/learning, newest first, each with its date and what it was about in plain words.
import { make } from "./api.js";
import { faceOf, nameOf, paint } from "./people.js";

export const LESSONS_SHOWN = 3;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-16" -> "Dec 16". */
export function dayOf(date) {
  const [, month, day] = /^\d{4}-(\d{2})-(\d{2})$/.exec(date ?? "") ?? [];
  if (month === undefined || MONTHS[Number(month) - 1] === undefined) return "";
  return `${MONTHS[Number(month) - 1]} ${Number(day)}`;
}

/** Topics are often saved as file slugs ("five-second-test"); read them as words. */
export function topicWordsOf(topic) {
  const words = String(topic ?? "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return words === "" ? "A lesson" : words[0].toUpperCase() + words.slice(1);
}

/** The strip for `agent`, or null when they haven't logged a lesson yet (the stage already says so). */
export function trainingOf(agent, learning) {
  const entries = (learning?.crew ?? []).find((each) => each.agent === agent)?.entries ?? [];
  if (entries.length === 0) return null;
  const strip = paint(make("section", "training"), agent);
  strip.setAttribute("aria-label", `What ${nameOf(agent)} learned lately`);
  const head = make("div", "training-head");
  head.append(faceOf(agent, { size: 28 }), make("h3", "", "Learned lately"));
  const list = make("ol", "training-list");
  for (const entry of entries.slice(0, LESSONS_SHOWN)) {
    const row = make("li", "lesson");
    const words = make("div", "lesson-words");
    words.append(make("b", "lesson-topic", topicWordsOf(entry.topic)));
    const said = entry.summary || entry.why;
    if (said) words.append(make("p", "lesson-said", said));
    const day = make("time", "lesson-day");
    const [month, date] = dayOf(entry.date).split(" ");
    if (date !== undefined) day.append(make("span", "lesson-month", month), " ", make("span", "lesson-date", date));
    day.dateTime = entry.date;
    row.append(day, words);
    list.append(row);
  }
  strip.append(head, list);
  return strip;
}
