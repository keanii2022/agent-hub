import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appendCapped, jsonLinesOf } from "./capped-log";

// The owner's log (step 113): what the owner says to the hall and the houses,
// and every button they tap on the phone. Local only (data/ is never
// committed). It answers which buttons earn their place and what the owner
// keeps typing that could be a button instead.

export type OwnerSaid = { at: string; kind: "said"; where: string; text: string };
export type OwnerTap = { at: string; kind: "tap"; button: string; label: string; screen: string };
export type OwnerEntry = OwnerSaid | OwnerTap;

const TEXT_LETTERS_AT_MOST = 2000;
const NAME_LETTERS_AT_MOST = 80;

export function ownerLogFileOf(dataFolder: string): string {
  return join(dataFolder, "owner-log.jsonl");
}

const plainName = (words: string) => words.replace(/\s+/g, " ").trim().slice(0, NAME_LETTERS_AT_MOST);

/** One message the owner sent, typed or spoken; `where` is "hall" or the house's project. */
export function logOwnerSaid(dataFolder: string, where: string, text: string, now: Date = new Date()): void {
  const said = text.trim();
  if (said === "") return;
  appendCapped(ownerLogFileOf(dataFolder), { at: now.toISOString(), kind: "said", where: plainName(where), text: said.slice(0, TEXT_LETTERS_AT_MOST) } satisfies OwnerSaid);
}

/** One button tap the phone reported; false when it named no button. */
export function logOwnerTap(dataFolder: string, tap: { button: unknown; label: unknown; screen: unknown }, now: Date = new Date()): boolean {
  const name = (value: unknown) => (typeof value === "string" ? plainName(value) : "");
  const button = name(tap.button);
  const label = name(tap.label) || button;
  if (button === "" && label === "") return false;
  appendCapped(ownerLogFileOf(dataFolder), { at: now.toISOString(), kind: "tap", button: button || label, label, screen: name(tap.screen) } satisfies OwnerTap);
  return true;
}

export function ownerLogOf(dataFolder: string, since: Date): OwnerEntry[] {
  return jsonLinesOf<OwnerEntry>(ownerLogFileOf(dataFolder), since).filter((entry) => entry.kind === "said" || entry.kind === "tap");
}

export type KnownButton = { id: string; label: string };

/** Every phone button with a fixed id: the page's own, and the ones the sheets add to the More menu (`button.id = "..."`). */
export function knownButtonsOf(phoneFolder: string): KnownButton[] {
  const known = new Map<string, string>();
  const page = join(phoneFolder, "index.html");
  if (existsSync(page)) {
    for (const [tag] of readFileSync(page, "utf8").matchAll(/<button\b[^>]*>/g)) {
      const id = /\sid="([^"]+)"/.exec(tag)?.[1];
      if (id === undefined) continue;
      known.set(id, /\s(?:data-label|aria-label|title)="([^"]+)"/.exec(tag)?.[1] ?? id);
    }
  }
  const scripts = existsSync(phoneFolder) ? readdirSync(phoneFolder).filter((name) => name.endsWith(".js")) : [];
  for (const script of scripts) {
    for (const found of readFileSync(join(phoneFolder, script), "utf8").matchAll(/[bB]utton\.id = "([\w-]+)";(?:[\s\S]{0,200}?aria-label", "([^"]+)")?/g)) {
      known.set(found[1], found[2] ?? found[1]);
    }
  }
  return [...known].map(([id, label]) => ({ id, label })).sort((one, other) => one.label.localeCompare(other.label));
}

/** Lower case, no punctuation, one space: "Run the tests!" and "run the tests" are the same ask. */
export function normalWordsOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^\p{L}\p{N}\s/]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type ButtonUse = { button: string; label: string; count: number; lastAt: string };
export type TypedOften = { words: string; count: number; lastAt: string };
export type OwnerUsage = { taps: number; messages: number; used: ButtonUse[]; neverUsed: KnownButton[]; typedOften: TypedOften[] };

const WHOLE_MESSAGE_LETTERS_AT_MOST = 80;
const OPENING_WORDS = 3;
const OPENING_SEEN_AT_LEAST = 3;
const TYPED_OFTEN_LISTED = 10;

/** Messages said twice or more word for word, and openings ("can you check ...") said three times or more. */
export function typedOftenOf(said: readonly OwnerSaid[]): TypedOften[] {
  const counts = new Map<string, TypedOften>();
  const add = (words: string, at: string) => {
    const seen = counts.get(words);
    counts.set(words, { words, count: (seen?.count ?? 0) + 1, lastAt: seen === undefined || at > seen.lastAt ? at : seen.lastAt });
  };
  const openings = new Map<string, TypedOften>();
  for (const entry of said) {
    const words = normalWordsOf(entry.text);
    if (words === "") continue;
    if (words.length <= WHOLE_MESSAGE_LETTERS_AT_MOST) add(words, entry.at);
    const opening = words.split(" ");
    if (opening.length > OPENING_WORDS) {
      const key = `${opening.slice(0, OPENING_WORDS).join(" ")} …`;
      const seen = openings.get(key);
      openings.set(key, { words: key, count: (seen?.count ?? 0) + 1, lastAt: seen === undefined || entry.at > seen.lastAt ? entry.at : seen.lastAt });
    }
  }
  const whole = [...counts.values()].filter((each) => each.count >= 2);
  const often = [...openings.values()].filter((each) => each.count >= OPENING_SEEN_AT_LEAST);
  return [...whole, ...often].sort((one, other) => other.count - one.count || other.lastAt.localeCompare(one.lastAt)).slice(0, TYPED_OFTEN_LISTED);
}

export function ownerUsageOf(entries: readonly OwnerEntry[], phoneFolder: string): OwnerUsage {
  const taps = entries.filter((entry): entry is OwnerTap => entry.kind === "tap");
  const said = entries.filter((entry): entry is OwnerSaid => entry.kind === "said");
  const used = new Map<string, ButtonUse>();
  for (const tap of taps) {
    const seen = used.get(tap.button);
    used.set(tap.button, { button: tap.button, label: tap.label, count: (seen?.count ?? 0) + 1, lastAt: seen === undefined || tap.at > seen.lastAt ? tap.at : seen.lastAt });
  }
  return {
    taps: taps.length,
    messages: said.length,
    used: [...used.values()].sort((one, other) => other.count - one.count || other.lastAt.localeCompare(one.lastAt)),
    neverUsed: knownButtonsOf(phoneFolder).filter((button) => !used.has(button.id)),
    typedOften: typedOftenOf(said),
  };
}
