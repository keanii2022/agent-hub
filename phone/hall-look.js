// Step 77b: the community hall's pure pieces, kept apart from the page so
// they can be tested alone: who looks like what, what a turn says, and the
// @names in a message.

/** A crew member's palette colour: their cottage's if they have one, else one picked from the name, the same every time. */
export function colourNameFor(agent, cottages) {
  const own = cottages.find((cottage) => cottage.name === agent)?.colour;
  if (own !== undefined) return own;
  const choices = [...new Set(cottages.map((cottage) => cottage.colour))];
  if (choices.length === 0) return "cloud";
  let hash = 0;
  for (const letter of String(agent)) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
  return choices[hash % choices.length];
}

/** True when an answer has the hall's shape; an older hub answers something else for /api/hall. */
export function isHallRead(read) {
  return read !== null && typeof read === "object" && Array.isArray(read.turns) && Array.isArray(read.roster) && typeof read.topic?.title === "string";
}

/** What one turn shows: whose it is, the name and role to print, and its words. */
export function turnLookOf(turn, roster) {
  if (turn.who === "landed") return { kind: "landed", label: "Landed on:", name: null, role: null, text: `Landed on: ${turn.text}` };
  if (turn.who === "noted") return { kind: "landed", label: "Saved to notes:", name: null, role: null, text: `Saved to notes: ${turn.text}` };
  if (turn.who === "handoff") return { kind: "handoff", label: `Hand-off to ${turn.project}:`, name: null, role: null, text: turn.job };
  if (turn.who === "you") return { kind: "you", name: null, role: null, text: turn.text };
  const member = roster.find((each) => each.agent === turn.agent);
  return { kind: "agent", name: turn.name ?? member?.name ?? turn.agent, role: member?.role ?? null, text: turn.text };
}

/**
 * The reply rounds that fold: in each round (the turns after one of yours) the
 * first crew turn leads and the round's other crew turns sit behind a chip
 * under it. Landed and noted cards always show. Rounds with nothing to fold
 * are left out.
 */
export function foldsOf(turns) {
  const folds = [];
  let round = null;
  turns.forEach((turn, at) => {
    if (turn.who === "you") round = null;
    else if (turn.who !== "agent") return;
    else if (round === null) {
      round = { lead: at, folded: [] };
      folds.push(round);
    } else round.folded.push(at);
  });
  return folds.filter((fold) => fold.folded.length > 0);
}

/** The words "That's a project" starts from: the last thing the crew landed on, else the last thing said. */
export function ideaStartOf(turns) {
  const landed = turns.findLast((turn) => turn.who === "landed");
  return (landed ?? turns.at(-1))?.text ?? "";
}

/** The composer's words with "@name " added: in place of a lone "@" just typed, else after a space. */
export function withMention(text, name) {
  const tag = `@${name} `;
  if (text.endsWith("@")) return text.slice(0, -1) + tag;
  if (text === "" || /\s$/.test(text)) return text + tag;
  return `${text} ${tag}`;
}

/**
 * A message cut into plain words and @mentions of roster members, longest
 * name first so "@Big Bro" is one mention. Case doesn't matter; an @ that
 * names nobody, or sits inside a word (an email), stays plain.
 */
export function mentionPartsOf(text, roster) {
  const names = roster.map((member) => member.name).sort((one, other) => other.length - one.length);
  const parts = [];
  let plain = "";
  let at = 0;
  while (at < text.length) {
    const startsWord = at === 0 || /\s|[(\[{"']/.test(text[at - 1]);
    const named = text[at] === "@" && startsWord ? names.find((name) => text.slice(at + 1, at + 1 + name.length).toLowerCase() === name.toLowerCase() && !/[\p{L}\p{N}_-]/u.test(text[at + 1 + name.length] ?? "")) : undefined;
    if (named === undefined) {
      plain += text[at];
      at += 1;
      continue;
    }
    if (plain !== "") parts.push({ text: plain });
    plain = "";
    const member = roster.find((each) => each.name === named);
    parts.push({ text: text.slice(at, at + 1 + named.length), agent: member.agent });
    at += 1 + named.length;
  }
  if (plain !== "") parts.push({ text: plain });
  return parts;
}

/**
 * Who the hall is waiting on while it answers: the crew member still mid-reply, else the first one the owner's
 * waiting message @named, else the crew as a whole (agent null). Null when nobody is answering.
 */
export function typingWhoOf(read) {
  if (read.answering !== true) return null;
  const last = read.turns.at(-1);
  const named = (agent) => read.roster.find((member) => member.agent === agent);
  if (last?.who === "agent" && named(last.agent) !== undefined) return { agent: last.agent, name: named(last.agent).name, live: true };
  // A name you @mentioned only says who's next until someone has answered it.
  const first = last?.who === "you" ? mentionPartsOf(last.text ?? "", read.roster).find((part) => part.agent !== undefined) : undefined;
  if (first !== undefined) return { agent: first.agent, name: named(first.agent).name, live: false };
  return { agent: null, name: "The crew", live: false };
}

/** The crew members whose replies arrived since `before`, oldest first; none when the topic changed or on the first read. */
export function newRepliersOf(before, read) {
  if (before === null || before === undefined || before.topic.id !== read.topic.id) return [];
  return read.turns.slice(before.turns.length).filter((turn) => turn.who === "agent").map((turn) => turn.agent);
}
