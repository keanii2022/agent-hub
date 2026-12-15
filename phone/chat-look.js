// The phone chat's pure helpers (step 61e): what the approval card, the status
// line and the log's answer lines say. No page, no fetch, so vitest can load it.

/** The five hotbar slots' words, by quick ask id; Parallel and Resume are named by the page. */
export const HOTBAR_LABELS = { next: "Next", left: "To do", commit: "Commit + push", phone: "Link" };

/**
 * What a request asks for, without the crew's name: "Jig wants to read PLAN.md"
 * is "read PLAN.md" when Jig is answering. The header names the crew once.
 * Words in any other shape come back whole.
 */
export function whatOf(words, display) {
  const opening = `${display} wants to `;
  return display !== "" && words.startsWith(opening) ? words.slice(opening.length) : words;
}

/** The card's title: the ask, starting with a capital. */
export function cardTitleOf(words, display) {
  const what = whatOf(words, display);
  return what === words ? words : what.charAt(0).toUpperCase() + what.slice(1);
}

/** The quiet log line an answer leaves: "Allowed: read PLAN.md". */
export function answerNoteOf(choice, what) {
  return `${choice === "allow" ? "Allowed" : "Denied"}: ${what}`;
}

const stepWords = (step) => `${step.number}. ${step.name}`;

/** The https port tailscale serve gives the hub's dev server preview (scripts/hub/phone-preview.ts). */
export const PREVIEW_PUBLIC_PORT = 8443;

/**
 * Where the status line's server link goes. On the served name it's the hub's
 * preview, which shows the house the phone picked first; elsewhere the port on
 * the page's own host, as before.
 * @returns {{ href: string, throughPreview: boolean }}
 */
export function serverLinkOf(place, server) {
  if (place.protocol === "https:" && place.hostname.endsWith(".ts.net")) return { href: `https://${place.hostname}:${PREVIEW_PUBLIC_PORT}/`, throughPreview: true };
  return { href: `${place.protocol}//${place.hostname}${server}`, throughPreview: false };
}

/** The pair link's token, and whether the address is /pair: the page puts / back either way. */
export function pairLinkIn(place) {
  return { atPair: place.pathname === "/pair", token: place.pathname === "/pair" && place.hash.length > 1 ? place.hash.slice(1) : null };
}

/**
 * The chat's one status line, from the read's plan and its "Step 61 · 2 to push · server :3000 up" line.
 * Git shows only what isn't zero; "no git", "pushed" and "no server" say nothing.
 * The widget's fun stats ("3 saves today · 5-day streak") ride along in funWords.
 * @returns {{ progress: { done: number, total: number } | null, planWords: string, gitWords: string, server: string | null, liveWords: string, funWords: string }}
 */
export function statusLineOf(plan, status) {
  const line = { progress: null, planWords: "", gitWords: "", server: null, liveWords: "", funWords: "" };
  if (plan) {
    line.progress = { done: plan.done, total: plan.total };
    const next = plan.current ?? plan.next[0] ?? null;
    const after = plan.done === plan.total ? "All done" : next === null ? "" : `Next: ${stepWords(next)}`;
    line.planWords = after === "" ? `${plan.done}/${plan.total}` : `${plan.done}/${plan.total} · ${after}`;
  }
  const parallel = /^parallel · (\d+) working$/.exec(status ?? "");
  if (parallel) {
    line.liveWords = `Parallel: ${parallel[1]} working`;
    return line;
  }
  const git = [];
  const fun = [];
  for (const words of (status ?? "").split(" · ")) {
    const server = /^server (:\d+) up$/.exec(words);
    if (server) line.server = server[1];
    else if (/^\d+ to push$/.test(words) && !words.startsWith("0 ")) git.push(words);
    else if (/^\d+ changed$/.test(words) && !words.startsWith("0 ")) git.push(words);
    else if (words === "not pushed yet") git.push(words);
    else if (/^(\d+ saves? today|\d+-day streak|day \d+|[\d,]+ saves? total)$/.test(words)) fun.push(words);
  }
  line.gitWords = git.join(" · ");
  line.funWords = fun.join(" · ");
  return line;
}

/**
 * The opened plan's rows (step 70): how far along, the last step done, the one
 * being worked on and the next two. `plan.lastDone` comes from the phone's read.
 * @returns {{ kind: "progress" | "done" | "now" | "next", words: string }[]}
 */
export function planRowsOf(plan) {
  if (!plan) return [];
  const rows = [{ kind: "progress", words: `${plan.done} of ${plan.total} done` }];
  if (plan.lastDone) rows.push({ kind: "done", words: `Done: ${stepWords(plan.lastDone)}` });
  if (plan.done === plan.total) return rows;
  if (plan.current) rows.push({ kind: "now", words: `Now: ${stepWords(plan.current)}` });
  for (const step of plan.next.slice(0, 2)) rows.push({ kind: "next", words: `Next: ${stepWords(step)}` });
  return rows;
}

/** Lines a reply folds past when it isn't the newest (step 70). */
export const FOLD_LINES = 8;

/**
 * Whether a reply runs past FOLD_LINES on a small phone, guessed from its
 * letters so the log folds it without measuring the page; a blank line counts as one.
 */
export function isLongReply(text, lettersPerLine = 36) {
  const lines = text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / lettersPerLine)), 0);
  return lines > FOLD_LINES;
}

/** How long a reply's bubble runs when the hub sent no `short` (step 125b). */
export const TLDR_LETTERS = 140;

/**
 * A crew reply's bubble words and whole answer (step 125b): the bubble is a
 * TLDR, the rest opens in its own sheet. The hub's `short` wins; without it the
 * first TLDR_LETTERS letters, cut at a space, with "…".
 * @returns {{ short: string, full: string, hasMore: boolean }}
 */
export function tldrOf(turn) {
  const full = typeof turn.full === "string" && turn.full !== "" ? turn.full : String(turn.text ?? "");
  const given = typeof turn.short === "string" ? turn.short.trim() : "";
  if (given !== "") return { short: given, full, hasMore: full.trim() !== given };
  const flat = full.replace(/^\s*(?:[-*#>]+|\d+\.)\s+/gm, "").replace(/[*`]/g, "").replace(/\s+/g, " ").trim();
  if (flat.length <= TLDR_LETTERS) return { short: flat, full, hasMore: false };
  const cut = flat.slice(0, TLDR_LETTERS);
  const atSpace = cut.lastIndexOf(" ");
  return { short: `${(atSpace > TLDR_LETTERS * 0.6 ? cut.slice(0, atSpace) : cut).replace(/[\s,;:.-]+$/, "")}…`, full, hasMore: true };
}

/** A turn that's the crew's own chatter (tool calls, system lines), not words for you. */
export function isNoiseTurn(turn) {
  return turn.who === "system" || turn.kind === "system" || turn.kind === "tool" || turn.system === true || turn.noise === true;
}

/**
 * The log in order: each turn, and the answer lines given during an exchange
 * after that exchange's last turn. `afterYou` counts the owner's messages sent
 * before the answer, so a line stays put while the reply grows or is saved.
 * @param {{ who: string }[]} turns
 * @param {{ afterYou: number, words: string }[]} notes
 * @returns {({ turnAt: number } | { note: string })[]}
 */
export function logItemsOf(turns, notes) {
  const items = [];
  let yous = 0;
  const notesFor = (count) => notes.filter((note) => note.afterYou === count).map((note) => ({ note: note.words }));
  turns.forEach((turn, at) => {
    if (turn.who === "you") {
      items.push(...notesFor(yous));
      yous += 1;
    }
    items.push({ turnAt: at });
  });
  items.push(...notesFor(yous));
  return items;
}

/** Houses in `others` the last poll didn't list: each gets one chime. */
export function newlyWaiting(before, others) {
  return others.filter((project) => !before.includes(project));
}

// ---- the house at work (step 61k)

/** What the crew in the house's strip are doing, from one read: "needs-you", "working" or "idle". */
export function workshopStateOf(read) {
  if (read.running && read.approvals.length > 0) return "needs-you";
  return read.running ? "working" : "idle";
}

const agentTurnsOf = (read) => (Array.isArray(read.turns) ? read.turns.filter((turn) => turn.who === "agent").length : 0);

/**
 * Whether a turn ended between two reads of the same house: it was running
 * and now isn't, or a whole reply landed between polls. `before` is null on
 * the first read after opening the house, so a turn already done never counts.
 * A reply that was stopped, timed out or errored isn't done: no cheer for it.
 */
export function turnFinished(before, after) {
  if (before === null || after.running || (after.ended ?? null) !== null) return false;
  return before.running || agentTurnsOf(after) > agentTurnsOf(before);
}

/** The "done" chime: three notes rising up a major chord, a buddy signing on; set apart from the reply's two-note ding and the knock's buzz. */
export const DONE_NOTES = [[784, 0, 0.16], [988, 0.085, 0.16], [1175, 0.17, 0.34]].flatMap(([from, at, length]) => [
  { type: "triangle", from, at, attack: 0.004, length, peak: 0.8 },
  { type: "sine", from, at, attack: 0.004, length, peak: 0.55 },
]);

/** Semitones each crew member's reply ding sits at, so you hear who answered: the builder low, the researcher bright. */
const VOICES = { hexx: -5, mello: -3, jig: -2, claude: 0, carmina: 2, mars: 4, maya: 7, sora: 9, neo: -7, "big-bro": -9, benjamin: 5 };
const SPREAD = [-5, -3, 0, 2, 4, 7, 9];

/** How much to raise or lower the reply ding for `agent`: 1 is the ding as written. Unknown names get a steady note of their own. */
export function voiceOf(agent) {
  const name = String(agent ?? "").toLowerCase();
  let steps = VOICES[name];
  if (steps === undefined) {
    let sum = 0;
    for (const letter of name) sum = (sum * 31 + letter.charCodeAt(0)) % 997;
    steps = SPREAD[sum % SPREAD.length];
  }
  return 2 ** (steps / 12);
}
